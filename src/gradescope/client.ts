/**
 * Authenticated Gradescope requests. Sends the saved cookies with no check beforehand;
 * if Gradescope answers with a redirect to /login (or 401), the session has expired, so
 * it re-logs in once (single-flight, under the cross-process lock) and retries once.
 */

import { getSession, refreshSession, type SignInOptions } from "../auth/session.js";
import { NetworkError, RateLimitedError } from "../utils/errors.js";
import { BASE_URL, USER_AGENT } from "./auth.js";

/**
 * A signed-in student calling a staff-only route gets 401 with JSON {"warning":"You are not
 * authorized to access this page."}. That is a role problem, not an expired session, so it must
 * not trigger a re-login.
 */
export async function isRoleDenied(res: Response): Promise<boolean> {
  if (res.status !== 401) return false;
  try {
    const body = JSON.parse(await res.clone().text()) as unknown;
    if (typeof body !== "object" || body === null) return false;
    return Object.values(body).some((v) => typeof v === "string" && /not authorized/i.test(v));
  } catch {
    return false;
  }
}

async function needsLogin(res: Response): Promise<boolean> {
  if (res.status === 401) return !(await isRoleDenied(res));
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location") ?? "";
    const path = location.startsWith("http") ? new URL(location).pathname : location;
    return path.startsWith("/login");
  }
  return false;
}

async function attempt(
  path: string,
  cookieHeader: string,
  init: RequestInit,
  doFetch: typeof fetch
): Promise<Response> {
  try {
    return await doFetch(`${BASE_URL}${path}`, {
      ...init,
      redirect: "manual",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html",
        ...(init.headers as Record<string, string> | undefined),
        Cookie: cookieHeader,
      },
    });
  } catch (err) {
    throw new NetworkError(
      "Could not reach Gradescope. Check your internet connection and try again.",
      err instanceof Error ? err : undefined
    );
  }
}

export async function gradescopeFetch(
  path: string,
  init: RequestInit = {},
  opts: SignInOptions = {}
): Promise<Response> {
  const doFetch = opts.fetch ?? fetch;
  const session = await getSession(opts);
  let res = await attempt(path, session.cookieHeader, init, doFetch);
  if (await needsLogin(res)) {
    const fresh = await refreshSession(session, opts);
    res = await attempt(path, fresh.cookieHeader, init, doFetch);
  }
  if (res.status === 429) {
    const seconds = Number(res.headers.get("retry-after"));
    throw new RateLimitedError(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined);
  }
  return res;
}
