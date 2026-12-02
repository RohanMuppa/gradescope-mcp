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

export function createMockGradescope(opts: { sessionValid?: boolean } = {}) {
  const calls: Recorded[] = [];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const method = init?.method ?? "GET";

    if (url.endsWith("/login") && method === "GET") {
      const headers = new Headers({ "content-type": "text/html" });
      headers.append("set-cookie", "_gradescope_session=sess1; path=/; secure; HttpOnly");
      return new Response(LOGIN_HTML, { status: 200, headers });
    }

    if (url.endsWith("/login") && method === "POST") {
      const form = new URLSearchParams(String(init?.body));
      const ok =
        form.get("session[email]") === GOOD_EMAIL &&
        form.get("session[password]") === GOOD_PASSWORD &&
        form.get("authenticity_token") === "FORM-TOKEN+xyz/&==";
      if (!ok) return new Response(LOGIN_HTML, { status: 200 });
      const headers = new Headers({ location: "https://www.gradescope.com/account" });
      headers.append("set-cookie", "signed_token=tok123; path=/; secure");
      headers.append("set-cookie", "remember_me=rm456; path=/; secure");
      return new Response(null, { status: 302, headers });
    }

    if (url.endsWith("/account")) {
      return opts.sessionValid
        ? new Response("<html>account</html>", { status: 200 })
        : new Response(null, { status: 302, headers: { location: "/login" } });
    }

    return new Response("not found", { status: 404 });
  });
  return { fetch: mock as unknown as typeof fetch, mock, calls };
}
