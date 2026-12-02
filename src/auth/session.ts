/**
 * Sign-in operations shared by the MCP tools, the CLI and future data tools.
 */

import {
  isSessionValid,
  loginToGradescope,
  type FetchLike,
} from "../gradescope/auth.js";
import { GradescopeError } from "../utils/errors.js";
import {
  credentialsPath,
  deleteStoredAuth,
  envCredentials,
  loadStoredAuth,
  resolveCredentials,
  saveStoredAuth,
  type CredentialSource,
} from "./credentials.js";

export const SIGN_IN_INSTRUCTION =
  "Not signed in to Gradescope. Walk the user through sign-in: ask for their Gradescope email, " +
  "then their password, then call gradescope_login. School-SSO users must first set a Gradescope " +
  "password at https://www.gradescope.com/reset_password with their school email.";

export interface SignInOptions {
  fetch?: FetchLike;
}

let memorySession: { email: string; cookies: Record<string, string> } | null = null;

/** Verify against Gradescope, and only on success save. Throws on failure. */
export async function loginAndSave(
  email: string,
  password: string,
  opts: SignInOptions = {}
): Promise<{ email: string; storedAt: string }> {
  const trimmed = email.trim();
  const { cookies } = await loginToGradescope(trimmed, password, opts.fetch);
  await saveStoredAuth({ email: trimmed, password, cookies });
  memorySession = null;
  return { email: trimmed, storedAt: credentialsPath() };
}

export async function logout(): Promise<{ removed: boolean; storedAt: string }> {
  memorySession = null;
  const removed = await deleteStoredAuth();
  return { removed, storedAt: credentialsPath() };
}

export interface AuthStatus {
  signedIn: boolean;
  email: string | null;
  source: CredentialSource | null;
  storedAt: string;
  savedAt: string | null;
}

/** Local check only: reports saved credentials, makes no network call. */
export async function authStatus(): Promise<AuthStatus> {
  const storedAt = credentialsPath();
  const env = envCredentials();
  if (env) {
    return { signedIn: true, email: env.email, source: "env", storedAt, savedAt: null };
  }
  const stored = await loadStoredAuth();
  if (stored) {
    return {
      signedIn: true,
      email: stored.email,
      source: "file",
      storedAt,
      savedAt: stored.savedAt || null,
    };
  }
  return { signedIn: false, email: null, source: null, storedAt, savedAt: null };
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
 * Cookies for an authenticated Gradescope request. Reuses the saved session,
 * and logs in again with the saved password when it has expired.
 * Throws AUTH_REQUIRED (with sign-in instructions) when nothing is saved.
 */
export async function getSession(opts: SignInOptions = {}): Promise<Session> {
  const creds = await resolveCredentials();
  if (!creds) {
    throw new GradescopeError(
      "AUTH_REQUIRED",
      SIGN_IN_INSTRUCTION,
      undefined,
      "Run the chat sign-in flow: ask for email and password, then call gradescope_login."
    );
  }

  const stored = creds.source === "file" ? await loadStoredAuth() : null;
  const known =
    memorySession?.email === creds.email ? memorySession.cookies : (stored?.cookies ?? {});
  if (await isSessionValid(known, opts.fetch)) return toSession(creds.email, known);

  const { cookies } = await loginToGradescope(creds.email, creds.password, opts.fetch);
  memorySession = { email: creds.email, cookies };
  if (creds.source === "file") {
    await saveStoredAuth({ email: creds.email, password: creds.password, cookies });
  }
  return toSession(creds.email, cookies);
}
