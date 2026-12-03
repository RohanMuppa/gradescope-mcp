/**
 * Sign-in operations shared by the MCP tools, the CLI and future data tools.
 */

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isSessionValid,
  loginToGradescope,
  logoutFromGradescope,
  type FetchLike,
} from "../gradescope/auth.js";
import { GradescopeError } from "../utils/errors.js";
import { withLock } from "./lock.js";
import {
  cooldownPath,
  credentialsPath,
  deleteStoredAuth,
  envCredentials,
  loadStoredAuth,
  lockPath,
  resolveCredentials,
  saveStoredAuth,
  type CredentialSource,
} from "./credentials.js";

export const LOGIN_COMMAND = "npx -y gradescope-mcp@latest login";

/** How an agent gets a person signed in. Every sign-in message uses this, so they never disagree. */
export const SIGN_IN_STEPS =
  `Ask the user to run \`${LOGIN_COMMAND}\` in a terminal they can type in. It asks for the password there, ` +
  "so the password never enters the chat. Only if they have no terminal, ask for their Gradescope email " +
  "and password and call gradescope_login.";

export const SIGN_IN_INSTRUCTION =
  `Not signed in to Gradescope. ${SIGN_IN_STEPS} School-SSO users must first set a Gradescope ` +
  "password at https://www.gradescope.com/reset_password with their school email.";

export interface SignInOptions {
  fetch?: FetchLike;
  /** How long to wait for another process's sign-in lock. Default 30 seconds. */
  lockWaitMs?: number;
}

/** After a saved password is rejected, automatic sign-in pauses this long. */
export const COOLDOWN_MS = 60_000;

interface MemorySession {
  email: string;
  cookies: Record<string, string>;
}

let memorySession: MemorySession | null = null;
let pending: Promise<Session> | null = null;
let lastAccount: string | null | undefined;
const accountListeners = new Set<() => void>();

/** Run `listener` when the signed-in account changes or signs out (use it to clear caches). */
export function onAccountChange(listener: () => void): () => void {
  accountListeners.add(listener);
  return () => accountListeners.delete(listener);
}

function observeAccount(email: string | null): void {
  const changed = lastAccount !== undefined && lastAccount !== email;
  lastAccount = email;
  if (!changed) return;
  memorySession = null;
  for (const l of accountListeners) l();
}

/** Drop the in-memory session (idle cleanup). The saved login on disk is untouched. */
export function dropSessionMemory(): void {
  memorySession = null;
}

/**
 * Cheap local check of who is signed in; fires onAccountChange listeners if another
 * process signed out or switched account. Data tools call it before reading their cache.
 */
export async function syncAccount(): Promise<string | null> {
  const creds = await resolveCredentials();
  observeAccount(creds?.email ?? null);
  return creds?.email ?? null;
}

async function readCooldown(): Promise<number> {
  try {
    const v = JSON.parse(await readFile(cooldownPath(), "utf8"));
    return typeof v.retryAt === "number" ? v.retryAt : 0;
  } catch {
    return 0;
  }
}

async function writeCooldown(retryAt: number): Promise<void> {
  const path = cooldownPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(path), `.cooldown.${randomBytes(6).toString("hex")}.tmp`);
  await writeFile(tmp, JSON.stringify({ retryAt }), { mode: 0o600 });
  await rename(tmp, path);
}

/**
 * Verify against Gradescope, and only on success save. Throws on failure.
 * Holds the cross-process lock, so it never races another process's re-login.
 */
export async function loginAndSave(
  email: string,
  password: string,
  opts: SignInOptions = {}
): Promise<{ email: string; storedAt: string }> {
  const trimmed = email.trim();
  await withLock(lockPath(), opts.lockWaitMs, async () => {
    const { cookies } = await loginToGradescope(trimmed, password, opts.fetch);
    await saveStoredAuth({ email: trimmed, password, cookies });
    await rm(cooldownPath(), { force: true });
  });
  memorySession = null;
  observeAccount(trimmed);
  return { email: trimmed, storedAt: credentialsPath() };
}

export interface LogoutResult {
  /** A saved login file existed and was deleted. */
  removed: boolean;
  /** Gradescope answered the logout request for the old session. */
  serverSignedOut: boolean;
  /** GRADESCOPE_EMAIL / GRADESCOPE_PASSWORD are set, so the user is still signed in. */
  envStillSet: boolean;
  storedAt: string;
}

/**
 * Sign out: delete the saved login from this computer, then end the session on
 * gradescope.com (best effort). Waits for a sign-in in progress instead of racing it,
 * and throws AUTH_IN_PROGRESS if one does not finish. Safe to run twice. Other server
 * processes notice on their next request, because getSession reads the file every time.
 */
export async function logout(opts: SignInOptions = {}): Promise<LogoutResult> {
  const { cookies, removed } = await withLock(lockPath(), opts.lockWaitMs, async () => {
    const stored = await loadStoredAuth();
    const cookies = { ...(stored?.cookies ?? {}), ...(memorySession?.cookies ?? {}) };
    const removed = await deleteStoredAuth();
    await rm(cooldownPath(), { force: true });
    return { cookies, removed };
  });
  memorySession = null;
  const env = envCredentials();
  observeAccount(env?.email ?? null);
  const serverSignedOut = await logoutFromGradescope(cookies, opts.fetch);
  return {
    removed,
    serverSignedOut,
    envStillSet: env !== null,
    storedAt: credentialsPath(),
  };
}

/** Plain-English summary of a sign-out, shared by the MCP tool and the CLI. */
export function logoutMessage(r: LogoutResult): string {
  if (r.envStillSet) {
    return (
      (r.removed ? "Deleted the saved Gradescope login from this computer, but " : "") +
      "you are still signed in through the GRADESCOPE_EMAIL and GRADESCOPE_PASSWORD settings " +
      "in your AI app's config. Remove those two settings and restart the app to fully sign out."
    );
  }
  if (!r.removed) return "You weren't signed in to Gradescope, so there was nothing to delete.";
  return "Signed out of Gradescope. Your saved email and password were deleted from this computer.";
}

export interface AuthStatus {
  signedIn: boolean;
  email: string | null;
  source: CredentialSource | null;
  storedAt: string;
  savedAt: string | null;
  /** true: Gradescope accepts the session now. false: it expired (it refreshes on the next request). null: not checked or could not reach Gradescope. */
  sessionLive: boolean | null;
}

/**
 * Reports saved credentials. With `verify`, makes one cheap request to Gradescope to
 * say whether the session is live. Never logs in and never changes anything.
 */
export async function authStatus(opts: SignInOptions & { verify?: boolean } = {}): Promise<AuthStatus> {
  const storedAt = credentialsPath();
  const env = envCredentials();
  const stored = env ? null : await loadStoredAuth();
  const email = env?.email ?? stored?.email ?? null;
  observeAccount(email);
  if (email === null) {
    return { signedIn: false, email: null, source: null, storedAt, savedAt: null, sessionLive: null };
  }
  const status: AuthStatus = {
    signedIn: true,
    email,
    source: env ? "env" : "file",
    storedAt,
    savedAt: stored?.savedAt || null,
    sessionLive: null,
  };
  if (!opts.verify) return status;
  const cookies =
    memorySession?.email === email ? memorySession.cookies : (stored?.cookies ?? {});
  try {
    status.sessionLive = await isSessionValid(cookies, opts.fetch);
  } catch {
    status.sessionLive = null;
  }
  return status;
}

export interface Session {
  email: string;
  cookies: Record<string, string>;
  cookieHeader: string;
}

function toSession(email: string, cookies: Record<string, string>): Session {
  return {
    email,
    cookies,
    cookieHeader: Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; "),
  };
}

/**
 * Cookies for an authenticated Gradescope request: the saved ones, with no network call.
 * The file is re-read every time, so cookies another process just minted are picked up.
 * Logs in only when nothing is saved but a password is (for example env credentials).
 * Use gradescopeFetch to send requests: it calls refreshSession when Gradescope rejects them.
 * Throws AUTH_REQUIRED (with sign-in instructions) when nobody is signed in.
 */
export async function getSession(opts: SignInOptions = {}): Promise<Session> {
  const creds = await resolveCredentials();
  observeAccount(creds?.email ?? null);
  if (!creds) throw requireSignIn();
  const cookies = await currentCookies(creds);
  if (Object.keys(cookies).length > 0) return toSession(creds.email, cookies);
  return refreshSession(toSession(creds.email, {}), opts);
}

async function currentCookies(creds: { email: string; source: CredentialSource }): Promise<Record<string, string>> {
  if (creds.source === "env") {
    return memorySession?.email === creds.email ? memorySession.cookies : {};
  }
  const stored = await loadStoredAuth();
  return stored?.email === creds.email ? stored.cookies : {};
}

/**
 * Replace a session Gradescope rejected. Parallel calls in this process share one attempt,
 * and processes take turns through a lock. Under the lock the saved cookies are re-read:
 * if they differ from the rejected ones, another process already logged in and they are
 * adopted instead of logging in again.
 */
export function refreshSession(rejected: Session, opts: SignInOptions = {}): Promise<Session> {
  pending ??= doRefresh(rejected, opts).finally(() => {
    pending = null;
  });
  return pending;
}

function sameCookies(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function requireSignIn(): GradescopeError {
  return new GradescopeError(
    "AUTH_REQUIRED",
    SIGN_IN_INSTRUCTION,
    undefined,
    SIGN_IN_STEPS
  );
}

async function doRefresh(rejected: Session, opts: SignInOptions): Promise<Session> {
  const creds = await resolveCredentials();
  observeAccount(creds?.email ?? null);
  if (!creds) throw requireSignIn();

  const login = async (email: string, password: string): Promise<Session> => {
    const { cookies } = await loginToGradescope(email, password, opts.fetch);
    memorySession = { email, cookies };
    return toSession(email, cookies);
  };

  if (creds.source === "env") {
    const now = await currentCookies(creds);
    if (Object.keys(now).length > 0 && !sameCookies(now, rejected.cookies)) return toSession(creds.email, now);
    return login(creds.email, creds.password);
  }

  return withLock(lockPath(), opts.lockWaitMs, async () => {
    const latest = await loadStoredAuth();
    observeAccount(latest?.email ?? null);
    if (!latest) throw requireSignIn();
    const adopted =
      Object.keys(latest.cookies).length > 0 &&
      (latest.email !== rejected.email || !sameCookies(latest.cookies, rejected.cookies));
    if (adopted) return toSession(latest.email, latest.cookies);

    const retryAt = await readCooldown();
    if (retryAt > Date.now()) throw rejectedPassword(retryAt);
    try {
      const session = await login(latest.email, latest.password);
      await saveStoredAuth({ email: latest.email, password: latest.password, cookies: session.cookies });
      return session;
    } catch (err) {
      if (err instanceof GradescopeError && err.code === "INVALID_CREDENTIALS") {
        const until = Date.now() + COOLDOWN_MS;
        await writeCooldown(until);
        throw rejectedPassword(until);
      }
      throw err;
    }
  });
}

function rejectedPassword(retryAt: number): GradescopeError {
  const seconds = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
  return new GradescopeError(
    "INVALID_CREDENTIALS",
    "Gradescope no longer accepts the saved password (it may have been changed), so automatic sign-in is paused " +
      `for ${seconds} more seconds to avoid locking the account. The user must sign in again with their current password. ${SIGN_IN_STEPS}`,
    undefined,
    "Sign in again as the message says. Do not call gradescope_logout."
  );
}
