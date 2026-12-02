import { describe, it, expect } from "vitest";
import {
  CookieJar,
  extractCsrfToken,
  isSessionValid,
  loginToGradescope,
} from "../../src/gradescope/auth.js";
import {
  createMockGradescope,
  GOOD_EMAIL,
  GOOD_PASSWORD,
  LOGIN_HTML,
} from "../helpers/mock-gradescope.js";

describe("extractCsrfToken", () => {
  it("prefers the form's hidden authenticity_token and decodes entities", () => {
    expect(extractCsrfToken(LOGIN_HTML)).toBe("FORM-TOKEN+xyz/&==");
  });

  it("falls back to the csrf-token meta tag", () => {
    const html = `<meta content="only-meta" name="csrf-token" />`;
    expect(extractCsrfToken(html)).toBe("only-meta");
  });

  it("returns null when there is no token", () => {
    expect(extractCsrfToken("<html></html>")).toBeNull();
  });
});

describe("CookieJar", () => {
  it("stores, overwrites and deletes cookies from Set-Cookie", () => {
    const jar = new CookieJar();
    const h = new Headers();
    h.append("set-cookie", "a=1; path=/; HttpOnly");
    h.append("set-cookie", "b=2; path=/");
    jar.update(h);
    expect(jar.header()).toBe("a=1; b=2");
    const h2 = new Headers();
    h2.append("set-cookie", "a=; Max-Age=0; path=/");
    h2.append("set-cookie", "b=3; path=/");
    jar.update(h2);
    expect(jar.toRecord()).toEqual({ b: "3" });
  });
});

describe("loginToGradescope", () => {
  it("posts the form fields and returns cookies on a redirect away from /login", async () => {
    const gs = createMockGradescope();
    const { cookies } = await loginToGradescope(GOOD_EMAIL, GOOD_PASSWORD, gs.fetch);
    expect(cookies).toMatchObject({
      _gradescope_session: "sess1",
      signed_token: "tok123",
      remember_me: "rm456",
    });

    const post = gs.calls[1];
    expect(post.init?.method).toBe("POST");
    expect(post.init?.redirect).toBe("manual");
    const headers = post.init?.headers as Record<string, string>;
    expect(headers.Cookie).toContain("_gradescope_session=sess1");
    expect(headers["User-Agent"]).toContain("Mozilla");
    const form = new URLSearchParams(String(post.init?.body));
    expect(Object.fromEntries(form)).toMatchObject({
      utf8: "✓",
      authenticity_token: "FORM-TOKEN+xyz/&==",
      "session[email]": GOOD_EMAIL,
      "session[password]": GOOD_PASSWORD,
      "session[remember_me]": "1",
      commit: "Log In",
      "session[remember_me_sso]": "0",
    });
  });

  it("maps a re-rendered login form to INVALID_CREDENTIALS with the SSO hint", async () => {
    const gs = createMockGradescope();
    const err = await loginToGradescope(GOOD_EMAIL, "wrong", gs.fetch).catch((e) => e);
    expect(err.code).toBe("INVALID_CREDENTIALS");
    expect(err.message).toContain("https://www.gradescope.com/reset_password");
    expect(err.message).not.toContain("wrong");
  });

  it("treats a redirect back to /login as a failure", async () => {
    const fetchFn = (async (url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? new Response(LOGIN_HTML, { status: 200 })
        : new Response(null, { status: 302, headers: { location: "/login" } })) as unknown as typeof fetch;
    const err = await loginToGradescope("a@b.c", "x", fetchFn).catch((e) => e);
    expect(err.code).toBe("INVALID_CREDENTIALS");
  });

  it("treats a redirect without a signed_token cookie as a failure", async () => {
    const fetchFn = (async (url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? new Response(LOGIN_HTML, { status: 200 })
        : new Response(null, { status: 302, headers: { location: "/account" } })) as unknown as typeof fetch;
    const err = await loginToGradescope("a@b.c", "x", fetchFn).catch((e) => e);
    expect(err.code).toBe("INVALID_CREDENTIALS");
  });

  it("turns a network failure into a friendly NETWORK_ERROR", async () => {
    const fetchFn = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const err = await loginToGradescope("a@b.c", "x", fetchFn).catch((e) => e);
    expect(err.code).toBe("NETWORK_ERROR");
    expect(err.message).toContain("internet connection");
  });

  it("reports PARSE_FAILED when the login form has no token", async () => {
    const fetchFn = (async () => new Response("<html></html>", { status: 200 })) as unknown as typeof fetch;
    const err = await loginToGradescope("a@b.c", "x", fetchFn).catch((e) => e);
    expect(err.code).toBe("PARSE_FAILED");
  });

  it("reports RATE_LIMITED on HTTP 429", async () => {
    const fetchFn = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    const err = await loginToGradescope("a@b.c", "x", fetchFn).catch((e) => e);
    expect(err.code).toBe("RATE_LIMITED");
  });
});

describe("isSessionValid", () => {
  it("is true only for a live signed_token, false for 401, other cookies alone, or no cookies", async () => {
    const live = () => createMockGradescope({ liveTokens: ["t"] }).fetch;
    expect(await isSessionValid({ signed_token: "t" }, live())).toBe(true);
    expect(await isSessionValid({ signed_token: "stale" }, live())).toBe(false);
    expect(await isSessionValid({ _gradescope_session: "s", remember_me: "r" }, live())).toBe(false);
    expect(await isSessionValid({}, live())).toBe(false);
  });
});
