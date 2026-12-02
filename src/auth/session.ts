/**
 * Sign-in operations shared by the MCP tools, the CLI and future data tools.
 */

import {
  isSessionValid,
  loginToGradescope,
  logoutFromGradescope,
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
 * Sign out: end the session on gradescope.com (best effort), then delete the saved
 * login from this computer. Safe to run twice. Other server processes notice on their
 * next request, because getSession reads the file every time.
 */
export async function logout(opts: SignInOptions = {}): Promise<LogoutResult> {
  const stored = await loadStoredAuth();
  const cookies = { ...(stored?.cookies ?? {}), ...(memorySession?.cookies ?? {}) };
  memorySession = null;
  const serverSignedOut = await logoutFromGradescope(cookies, opts.fetch);
  const removed = await deleteStoredAuth();
  return {
    removed,
    serverSignedOut,
    envStillSet: envCredentials() !== null,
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
