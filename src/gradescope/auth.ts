/**
 * Gradescope web login: fetch the login form, post credentials, collect cookies.
 * `fetch` is injectable so tests never touch the network.
 */

import {
  GradescopeError,
  NetworkError,
  ParseError,
  RateLimitedError,
} from "../utils/errors.js";

export type FetchLike = typeof fetch;

export const BASE_URL = "https://www.gradescope.com";
export const RESET_PASSWORD_URL = `${BASE_URL}/reset_password`;

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

export class CookieJar {
  private readonly cookies = new Map<string, string>();

  constructor(initial: Record<string, string> = {}) {
    for (const [name, value] of Object.entries(initial)) {
      this.cookies.set(name, value);
    }
  }

  update(headers: Headers): void {
    for (const line of headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age\s*=\s*0*$/i.test(a));
      if (value === "" || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  toRecord(): Record<string, string> {
    return Object.fromEntries(this.cookies);
  }

  get size(): number {
    return this.cookies.size;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  const value = m?.[2] ?? m?.[3];
  return value === undefined ? undefined : decodeEntities(value);
}

/** Prefer the login form's hidden authenticity_token, fall back to the csrf-token meta tag. */
export function extractCsrfToken(html: string): string | null {
  for (const tag of html.match(/<input\b[^>]*>/gi) ?? []) {
    if (attr(tag, "name") === "authenticity_token") {
      const value = attr(tag, "value");
      if (value) return value;
    }
  }
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (attr(tag, "name") === "csrf-token") {
      const value = attr(tag, "content");
      if (value) return value;
    }
  }
  return null;
}

export const WRONG_CREDENTIALS_MESSAGE =
  "Gradescope did not accept that email and password. Check both and try again. " +
  'If you normally use "Log in with your school" (SSO), you first need to set a Gradescope password: ' +
  `go to ${RESET_PASSWORD_URL}, enter your school email, and follow the email link. Then sign in with that new password.`;

async function send(
  doFetch: FetchLike,
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await doFetch(url, init);
  } catch (err) {
    throw new NetworkError(
      "Could not reach Gradescope. Check your internet connection and try again.",
      err instanceof Error ? err : undefined
    );
  }
}

function checkStatus(res: Response): void {
  if (res.status === 429) throw new RateLimitedError();
  if (res.status >= 500) {
    throw new NetworkError(
      `Gradescope is having trouble right now (HTTP ${res.status}). Try again in a few minutes.`
    );
  }
}

export interface LoginResult {
  cookies: Record<string, string>;
}

export async function loginToGradescope(
  email: string,
  password: string,
  doFetch: FetchLike = fetch
): Promise<LoginResult> {
  const jar = new CookieJar();
  const baseHeaders = { "User-Agent": USER_AGENT, Accept: "text/html" };

  const page = await send(doFetch, `${BASE_URL}/login`, {
    method: "GET",
    headers: baseHeaders,
    redirect: "manual",
  });
  checkStatus(page);
  if (page.status !== 200) {
    throw new ParseError(
      "Could not load the Gradescope login page.",
      "HTTP 200",
      `HTTP ${page.status}`
    );
  }
  jar.update(page.headers);
  const csrf = extractCsrfToken(await page.text());
  if (!csrf) {
    throw new ParseError(
      "Could not read the Gradescope login form.",
      "authenticity_token",
      "none"
    );
  }

  const body = new URLSearchParams({
    utf8: "✓",
    authenticity_token: csrf,
    "session[email]": email,
    "session[password]": password,
    "session[remember_me]": "1",
    commit: "Log In",
    "session[remember_me_sso]": "0",
  });

  const res = await send(doFetch, `${BASE_URL}/login`, {
    method: "POST",
    headers: {
      ...baseHeaders,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: jar.header(),
      Origin: BASE_URL,
      Referer: `${BASE_URL}/login`,
    },
    body: body.toString(),
    redirect: "manual",
  });
  checkStatus(res);
  jar.update(res.headers);

  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location") ?? "";
    const path = location.startsWith("http") ? new URL(location).pathname : location;
    const cookies = jar.toRecord();
    // Gradescope sets signed_token only for an authenticated session.
    if (!path.startsWith("/login") && cookies.signed_token) return { cookies };
  }
  throw new GradescopeError(
    "INVALID_CREDENTIALS",
    WRONG_CREDENTIALS_MESSAGE,
    undefined,
    "Ask the user to re-enter their Gradescope email and password, and mention the school-SSO password step."
  );
}

/** True if the saved cookies still reach a signed-in page. */
/**
 * Best effort: end the session on gradescope.com too, so the saved cookies stop working
 * even if a copy survives. Never throws; returns whether Gradescope answered.
 */
export async function logoutFromGradescope(
  cookies: Record<string, string>,
  doFetch: FetchLike = fetch
): Promise<boolean> {
  const jar = new CookieJar(cookies);
  if (jar.size === 0) return false;
  try {
    const res = await doFetch(`${BASE_URL}/logout`, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "text/html", Cookie: jar.header() },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

export async function isSessionValid(
  cookies: Record<string, string>,
  doFetch: FetchLike = fetch
): Promise<boolean> {
  const jar = new CookieJar(cookies);
  if (jar.size === 0) return false;
  const res = await send(doFetch, `${BASE_URL}/account`, {
    method: "GET",
    headers: { "User-Agent": USER_AGENT, Accept: "text/html", Cookie: jar.header() },
    redirect: "manual",
  });
  return res.status === 200;
}
