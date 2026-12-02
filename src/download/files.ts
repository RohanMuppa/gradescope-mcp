/**
 * Where downloads go and how bytes are fetched and written safely.
 * Signed storage URLs (S3 and similar) are fetched without any Gradescope cookie.
 */

import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import nodePath, { dirname, join, posix, win32 } from "node:path";
import { gsRequest, sharedLimiter, type GsContext } from "../gradescope/api.js";
import { GradescopeError, NetworkError } from "../utils/errors.js";

const POSIX_SYSTEM_FOLDERS = ["/etc", "/usr", "/bin", "/sbin", "/System", "/Library", "/dev", "/proc", "/sys", "/boot", "/root"];
const WINDOWS_SYSTEM_FOLDERS = ["Windows", "Program Files", "Program Files (x86)", "ProgramData", "System Volume Information", "$Recycle.Bin"];

/** The `node:path` API for one platform. Tests pass `win32` to check Windows rules on any OS. */
export type PathApi = typeof posix;

export function defaultRoot(home = homedir(), p: PathApi = nodePath): string {
  return p.join(home, "Downloads", "Gradescope");
}

/** Validates the destination. Refuses the home folder itself, hidden folders and system folders. */
export function resolveRoot(downloadPath: string | undefined, home = homedir(), p: PathApi = nodePath): string {
  const windows = p === win32;
  const fold = (x: string) => (windows ? x.toLowerCase() : x);
  const root = p.resolve(downloadPath ?? defaultRoot(home, p));
  const refuse = (why: string) =>
    new GradescopeError("VALIDATION_ERROR", `Will not save into ${root}: ${why}. Pick a normal folder such as ~/Downloads/Gradescope.`);
  if (downloadPath !== undefined) {
    if (!p.isAbsolute(downloadPath)) {
      throw new GradescopeError("VALIDATION_ERROR", "downloadPath must be an absolute folder path.");
    }
    if (windows && /^[\\/]{2}[.?][\\/]/.test(downloadPath)) throw refuse("it is a device path");
    if (windows && !/^([a-zA-Z]:[\\/]|[\\/]{2}[^\\/])/.test(downloadPath)) throw refuse("it has no drive letter");
  }
  const homeDir = p.resolve(home);
  const driveRoot = p.parse(root).root;
  if (fold(root) === fold(homeDir) || fold(root) === fold(driveRoot)) throw refuse("that is your home folder or the drive root");
  const inHome = fold(root).startsWith(fold(homeDir) + p.sep);
  if (inHome && p.relative(homeDir, root).split(p.sep).some((part) => part.startsWith("."))) throw refuse("it is inside a hidden folder");
  if (!inHome) {
    const parts = p.relative(driveRoot, root).split(p.sep).filter(Boolean);
    const systemFolders = windows ? WINDOWS_SYSTEM_FOLDERS.map((f) => f.toLowerCase()) : POSIX_SYSTEM_FOLDERS;
    const top = windows ? parts[0]?.toLowerCase() : `/${parts[0] ?? ""}`;
    if (top !== undefined && systemFolders.includes(top)) throw refuse("it is a system folder");
    if (windows && driveRoot.startsWith("\\\\") && parts.length === 0) throw refuse("that is a network share root");
  }
  return root;
}

export const SIGNED_HOST = /(^|\.)(amazonaws\.com|cloudfront\.net|gradescope\.com)$/i;

export function assertSignedUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new GradescopeError("PARSE_FAILED", "Gradescope gave a download link that is not a URL.");
  }
  if (u.protocol !== "https:" || !SIGNED_HOST.test(u.hostname)) {
    throw new GradescopeError("PARSE_FAILED", `Refusing to download from an unexpected host (${u.hostname}).`);
  }
  return u;
}

const startsWithPdf = (b: Uint8Array) => b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export interface FetchOptions {
  expectPdf?: boolean;
  maxBytes?: number;
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new GradescopeError("VALIDATION_ERROR", "File is larger than the size cap.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > maxBytes) throw new GradescopeError("VALIDATION_ERROR", "File is larger than the size cap.");
  return bytes;
}

function checkBody(bytes: Uint8Array, contentType: string | null, opts: FetchOptions): void {
  if (opts.expectPdf && !startsWithPdf(bytes)) {
    throw new GradescopeError("PARSE_FAILED", "Gradescope sent a web page instead of a PDF (the link may have expired or you may be signed out).");
  }
  if (!opts.expectPdf && /text\/html/i.test(contentType ?? "")) {
    throw new GradescopeError("PARSE_FAILED", "Gradescope sent a web page instead of the file.");
  }
}

/** A signed storage link: plain fetch, no cookies, short retry on server errors. */
export async function fetchSigned(ctx: GsContext, url: string, opts: FetchOptions = {}): Promise<Uint8Array> {
  assertSignedUrl(url);
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const doFetch = ctx.fetch ?? fetch;
  const delays = [1500, 4000];
  for (let attempt = 0; ; attempt++) {
    await (ctx.limiter ?? sharedLimiter).consume();
    try {
      const res = await doFetch(url, { redirect: "follow", headers: { "User-Agent": "gradescope-mcp" } });
      if (res.status >= 500 && attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
      if (res.status === 403 || res.status === 404) {
        throw new GradescopeError("NOT_FOUND", "The download link was refused or expired.");
      }
      if (!res.ok) throw new GradescopeError("UNKNOWN_ERROR", `Download failed (HTTP ${res.status}).`);
      const bytes = await readCapped(res, opts.maxBytes ?? 512 * 1024 * 1024);
      checkBody(bytes, res.headers.get("content-type"), opts);
      return bytes;
    } catch (err) {
      if (err instanceof GradescopeError) throw err;
      if (attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
      throw new NetworkError("Could not download the file.", err instanceof Error ? err : undefined);
    }
  }
}

/** A gradescope.com path (graded copy PDF). Cookies go only to gradescope.com. A redirect to storage is followed without them. */
export async function fetchGradescopeFile(ctx: GsContext, path: string, opts: FetchOptions = {}): Promise<Uint8Array> {
  let target = path;
  for (let hops = 0; hops < 3; hops++) {
    const res = await gsRequest(ctx, target, { headers: { Accept: "*/*" } }, "the file");
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new GradescopeError("PARSE_FAILED", "Gradescope redirected without a destination.");
      const url = new URL(location, "https://www.gradescope.com");
      if (url.hostname === "www.gradescope.com") {
        target = `${url.pathname}${url.search}`;
        continue;
      }
      return fetchSigned(ctx, url.toString(), opts);
    }
    if (!res.ok) throw new GradescopeError("UNKNOWN_ERROR", `Download failed (HTTP ${res.status}).`);
    const bytes = await readCapped(res, opts.maxBytes ?? 512 * 1024 * 1024);
    checkBody(bytes, res.headers.get("content-type"), opts);
    return bytes;
  }
  throw new GradescopeError("PARSE_FAILED", "Too many redirects while downloading.");
}

/** Write through a .part file and rename, so a crash never leaves a half file under the real name. */
export async function writeAtomic(dest: string, data: Uint8Array | string): Promise<{ size: number; mtimeMs: number }> {
  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.download-${randomBytes(4).toString("hex")}.part`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  const s = await stat(dest);
  return { size: s.size, mtimeMs: s.mtimeMs };
}
