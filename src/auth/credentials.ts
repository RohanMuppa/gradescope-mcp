/**
 * Credential storage. One module owns where credentials live and who wins.
 * Env vars (GRADESCOPE_EMAIL / GRADESCOPE_PASSWORD) override the saved file.
 * The file is 0600 in a 0700 directory and is written atomically.
 */

import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface StoredAuth {
  email: string;
  password: string;
  cookies: Record<string, string>;
  savedAt: string;
}

export type CredentialSource = "env" | "file";

export interface ResolvedCredentials {
  email: string;
  password: string;
  source: CredentialSource;
}

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.GRADESCOPE_MCP_CONFIG_DIR) return env.GRADESCOPE_MCP_CONFIG_DIR;
  if (process.platform === "win32" && env.APPDATA) {
    return join(env.APPDATA, "gradescope-mcp");
  }
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "gradescope-mcp");
}

export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), "credentials.json");
}

export function lockPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), ".auth.lock");
}

export function cooldownPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), "auth-cooldown.json");
}

export async function loadStoredAuth(): Promise<StoredAuth | null> {
  let raw: string;
  try {
    raw = await readFile(credentialsPath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    const data = JSON.parse(raw) as Partial<StoredAuth>;
    if (typeof data.email !== "string" || typeof data.password !== "string") {
      return null;
    }
    return {
      email: data.email,
      password: data.password,
      cookies: data.cookies && typeof data.cookies === "object" ? data.cookies : {},
      savedAt: typeof data.savedAt === "string" ? data.savedAt : "",
    };
  } catch {
    return null;
  }
}

export async function saveStoredAuth(
  auth: Omit<StoredAuth, "savedAt">
): Promise<StoredAuth> {
  const stored: StoredAuth = { ...auth, savedAt: new Date().toISOString() };
  const path = credentialsPath();
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});
  const tmp = join(dir, `.credentials.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
    await chmod(tmp, 0o600).catch(() => {});
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return stored;
}

/** Delete saved credentials and session. Returns true if a file existed. */
export async function deleteStoredAuth(): Promise<boolean> {
  try {
    await rm(credentialsPath());
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

export function envCredentials(
  env: NodeJS.ProcessEnv = process.env
): ResolvedCredentials | null {
  const email = env.GRADESCOPE_EMAIL?.trim();
  const password = env.GRADESCOPE_PASSWORD;
  if (!email || !password) return null;
  return { email, password, source: "env" };
}

export async function resolveCredentials(): Promise<ResolvedCredentials | null> {
  const fromEnv = envCredentials();
  if (fromEnv) return fromEnv;
  const stored = await loadStoredAuth();
  if (!stored) return null;
  return { email: stored.email, password: stored.password, source: "file" };
}
