/**
 * Mock Gradescope for tests: serves the login form and judges the posted credentials.
 */

import { vi } from "vitest";

export const GOOD_EMAIL = "student@school.edu";
export const GOOD_PASSWORD = "correct horse";

export const LOGIN_HTML = `<html><head>
<meta name="csrf-param" content="authenticity_token" />
<meta name="csrf-token" content="META-TOKEN+abc==" />
</head><body><form action="/login" accept-charset="UTF-8" method="post">
<input name="utf8" type="hidden" value="&#x2713;" autocomplete="off" />
<input type="hidden" name="authenticity_token" value="FORM-TOKEN+xyz/&amp;==" autocomplete="off" />
<input type="email" name="session[email]" />
</form></body></html>`;

export interface Recorded {
  url: string;
  init?: RequestInit;
}

const ACCOUNT_HTML = "<html><body><h1>Your Courses</h1></body></html>";

/**
 * Behaves like gradescope.com as measured on 2026-12-02:
 * - a good login answers 302 to an absolute /account URL and sets signed_token and remember_me;
 *   a bad one re-renders the login form with 200
 * - signed_token is the only cookie that authenticates; pages answer 401 (not a redirect) without it
 * - /logout answers 302 to the home page and invalidates every session of the account
 * `liveTokens` lists the signed_token values that are signed in; each good login mints a new one.
 */
export function createMockGradescope(opts: { liveTokens?: string[] } = {}) {
  const calls: Recorded[] = [];
  const live = opts.liveTokens ?? [];
  let minted = 0;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname;
    const signedToken = /(?:^|;\s*)signed_token=([^;]*)/.exec(
      new Headers(init?.headers).get("cookie") ?? ""
    )?.[1];
    const authed = signedToken !== undefined && live.includes(signedToken);

    if (path === "/login" && method === "GET") {
      const headers = new Headers({ "content-type": "text/html" });
      headers.append("set-cookie", "_gradescope_session=sess1; path=/; secure; HttpOnly");
      return new Response(LOGIN_HTML, { status: 200, headers });
    }

    if (path === "/login" && method === "POST") {
      const form = new URLSearchParams(String(init?.body));
      const ok =
        form.get("session[email]") === GOOD_EMAIL &&
        form.get("session[password]") === GOOD_PASSWORD &&
        form.get("authenticity_token") === "FORM-TOKEN+xyz/&==";
      if (!ok) return new Response(LOGIN_HTML, { status: 200 });
      const token = `tok${123 + minted++}`;
      live.push(token);
      const headers = new Headers({ location: "https://www.gradescope.com/account" });
      headers.append("set-cookie", `signed_token=${token}; path=/; secure; expires=Sat, 02 Dec 2046 00:00:00 GMT`);
      headers.append("set-cookie", "remember_me=rm456; path=/; secure; expires=Sat, 02 Dec 2046 00:00:00 GMT");
      return new Response(null, { status: 302, headers });
    }

    if (path === "/logout") {
      live.length = 0;
      return new Response(null, { status: 302, headers: { location: "https://www.gradescope.com/" } });
    }

    if (path === "/account" || path === "/courses" || path.startsWith("/courses/")) {
      return authed
        ? new Response(ACCOUNT_HTML, { status: 200, headers: { "content-type": "text/html" } })
        : new Response("Unauthorized", { status: 401 });
    }

    return new Response("not found", { status: 404 });
  });
  return { fetch: mock as unknown as typeof fetch, mock, calls, live };
}
