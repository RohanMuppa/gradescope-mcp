import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "../helpers/mock-gradescope.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

type Creds = typeof import("../../src/auth/credentials.js");
let c: Creds;
let gradescopeFetch: typeof import("../../src/gradescope/client.js").gradescopeFetch;

beforeEach(async () => {
  vi.resetModules();
  c = await import("../../src/auth/credentials.js");
  ({ gradescopeFetch } = await import("../../src/gradescope/client.js"));
});

const get = (fetch: typeof globalThis.fetch, path: string, cookie?: string) =>
  fetch(`https://www.gradescope.com${path}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });

describe("fake matches gradescope.com as measured on 2026-12-02", () => {
  it("answers 401, not a redirect, without a live signed_token", async () => {
    const gs = createMockGradescope({ liveTokens: ["t"] });
    for (const cookie of [undefined, "signed_token=bogus", "_gradescope_session=s", "remember_me=r"]) {
      expect((await get(gs.fetch, "/account", cookie)).status).toBe(401);
    }
    expect((await get(gs.fetch, "/courses/1", "signed_token=t")).status).toBe(200);
  });

  it("a good login redirects to an absolute /account URL and sets signed_token and remember_me", async () => {
    const gs = createMockGradescope();
    const { loginToGradescope } = await import("../../src/gradescope/auth.js");
    const { cookies } = await loginToGradescope(GOOD_EMAIL, GOOD_PASSWORD, gs.fetch);
    const post = await gs.mock.mock.results[1].value;
    expect(post.status).toBe(302);
    expect(post.headers.get("location")).toBe("https://www.gradescope.com/account");
    expect(Object.keys(cookies).sort()).toEqual(["_gradescope_session", "remember_me", "signed_token"]);
    expect((await get(gs.fetch, "/account", `signed_token=${cookies.signed_token}`)).status).toBe(200);
  });

  it("logout redirects home and invalidates every session of the account", async () => {
    const gs = createMockGradescope({ liveTokens: ["a", "b"] });
    const res = await get(gs.fetch, "/logout", "signed_token=a");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://www.gradescope.com/");
    expect((await get(gs.fetch, "/account", "signed_token=b")).status).toBe(401);
  });

  it("signing out on the website kills the saved session, and the next call logs in again", async () => {
    await c.saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "saved" } });
    const gs = createMockGradescope({ liveTokens: ["saved"] });
    expect((await gradescopeFetch("/account", {}, { fetch: gs.fetch })).status).toBe(200);
    await get(gs.fetch, "/logout", "signed_token=saved");
    gs.calls.length = 0;
    expect((await gradescopeFetch("/account", {}, { fetch: gs.fetch })).status).toBe(200);
    expect(gs.calls.map((x) => `${x.init?.method ?? "GET"} ${new URL(x.url).pathname}`)).toEqual([
      "GET /account",
      "GET /login",
      "POST /login",
      "GET /account",
    ]);
    gs.calls.length = 0;
    expect((await gradescopeFetch("/account", {}, { fetch: gs.fetch })).status).toBe(200);
    expect(gs.calls).toHaveLength(1);
  });

  it("defensive: a 302 to /login is also treated as an expired session", async () => {
    await c.saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "old" } });
    const gs = createMockGradescope();
    const redirecting = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await gs.fetch(input, init);
      return res.status === 401
        ? new Response(null, { status: 302, headers: { location: "/login" } })
        : res;
    }) as unknown as typeof globalThis.fetch;
    expect((await gradescopeFetch("/account", {}, { fetch: redirecting })).status).toBe(200);
  });
});
