import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "../helpers/mock-gradescope.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

const cfg = useTempConfigDir();

type Session = typeof import("../../src/auth/session.js");
type Creds = typeof import("../../src/auth/credentials.js");
let s: Session;
let c: Creds;
let gradescopeFetch: typeof import("../../src/gradescope/client.js").gradescopeFetch;

beforeEach(async () => {
  vi.resetModules();
  s = await import("../../src/auth/session.js");
  c = await import("../../src/auth/credentials.js");
  ({ gradescopeFetch } = await import("../../src/gradescope/client.js"));
});

/** Gradescope where only the listed signed_token values are live sessions. */
function gradescope(liveTokens: string[]) {
  const base = createMockGradescope();
  let logins = 0;
  let checks = 0;
  const urls: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/account") || url.endsWith("/courses")) {
      checks++;
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      const live = liveTokens.some((t) => cookie.includes(`signed_token=${t}`));
      return live
        ? new Response("ok", { status: 200 })
        : new Response(null, { status: 302, headers: { location: "/login" } });
    }
    if (url.endsWith("/login") && init?.method === "POST") logins++;
    return base.fetch(input, init);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, urls, logins: () => logins, checks: () => checks, live: liveTokens };
}

const request = (gs: { fetch: typeof globalThis.fetch }) =>
  gradescopeFetch("/courses", {}, { fetch: gs.fetch });

async function saveExpired(email = GOOD_EMAIL, password = GOOD_PASSWORD) {
  await c.saveStoredAuth({ email, password, cookies: { signed_token: "old" } });
}

describe("single-flight", () => {
  it("N parallel requests with an expired session trigger one login", async () => {
    await saveExpired();
    const gs = gradescope([]);
    gs.live.push("tok123");
    const results = await Promise.all(Array.from({ length: 8 }, () => request(gs)));
    expect(gs.logins()).toBe(1);
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect((await c.loadStoredAuth())?.cookies.signed_token).toBe("tok123");
  });

  it("happy path sends saved cookies and never calls /account", async () => {
    await saveExpired();
    const gs = gradescope(["old"]);
    await request(gs);
    await request(gs);
    expect(gs.urls.filter((u) => u.endsWith("/account"))).toEqual([]);
    expect(gs.logins()).toBe(0);
  });
});

describe("adopting another process's login", () => {
  it("uses cookies another process saved while this one waited for the lock", async () => {
    await saveExpired();
    const gs = gradescope(["fresh"]);
    // Another process holds the lock, logs in, saves new cookies, then releases.
    const lockDir = c.lockPath();
    await mkdir(lockDir, { recursive: true });
    await writeFile(join(lockDir, "owner.json"), JSON.stringify({ pid: process.pid, nonce: "peer" }));
    const pending = request(gs);
    await new Promise((r) => setTimeout(r, 250));
    await c.saveStoredAuth({
      email: GOOD_EMAIL,
      password: GOOD_PASSWORD,
      cookies: { signed_token: "fresh" },
    });
    const { rm } = await import("node:fs/promises");
    await rm(lockDir, { recursive: true });

    expect((await pending).status).toBe(200);
    expect(gs.logins()).toBe(0);
  });

  it("does not log in again when a peer's file was already refreshed", async () => {
    await saveExpired();
    const gs = gradescope(["fresh"]);
    gs.live.push("tok123");
    await request(gs); // logs in once, file holds tok123
    gs.live.length = 0;
    gs.live.push("fresh");
    await c.saveStoredAuth({
      email: GOOD_EMAIL,
      password: GOOD_PASSWORD,
      cookies: { signed_token: "fresh" },
    });
    expect((await request(gs)).status).toBe(200);
    expect(gs.logins()).toBe(1);
  });
});

describe("rejected saved password", () => {
  it("pauses automatic sign-in so processes don't hammer Gradescope", async () => {
    await saveExpired(GOOD_EMAIL, "changed-password");
    const gs = gradescope([]);
    const first = await request(gs).catch((e) => e);
    expect(first.code).toBe("INVALID_CREDENTIALS");
    expect(first.message).toContain("gradescope_login");
    const loginsAfterFirst = gs.logins();
    const second = await request(gs).catch((e) => e);
    expect(second.code).toBe("INVALID_CREDENTIALS");
    expect(gs.logins()).toBe(loginsAfterFirst);
  });

  it("an explicit gradescope_login clears the pause", async () => {
    await saveExpired(GOOD_EMAIL, "changed-password");
    const gs = gradescope([]);
    await request(gs).catch(() => {});
    await s.loginAndSave(GOOD_EMAIL, GOOD_PASSWORD, { fetch: gs.fetch });
    gs.live.push("tok123");
    expect((await request(gs)).status).toBe(200);
  });
});

describe("sign-out and account switch invalidate caches", () => {
  it("fires when another process deletes the saved login", async () => {
    await saveExpired();
    const gs = gradescope(["old"]);
    await s.getSession({ fetch: gs.fetch });
    const cleared = vi.fn();
    s.onAccountChange(cleared);
    await c.deleteStoredAuth(); // as if another process signed out
    expect(await s.syncAccount()).toBeNull();
    expect(cleared).toHaveBeenCalledTimes(1);
    await expect(s.getSession({ fetch: gs.fetch })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("fires when another process switches to a different account, and not for a re-login of the same one", async () => {
    await saveExpired();
    await s.syncAccount();
    const cleared = vi.fn();
    s.onAccountChange(cleared);
    await c.saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "x" } });
    await s.syncAccount();
    expect(cleared).not.toHaveBeenCalled();
    await c.saveStoredAuth({ email: "other@school.edu", password: "pw", cookies: { signed_token: "y" } });
    await s.syncAccount();
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it("clears the cache on this process's own logout and account switch", async () => {
    const gs = gradescope([]);
    await s.loginAndSave(GOOD_EMAIL, GOOD_PASSWORD, { fetch: gs.fetch });
    const cleared = vi.fn();
    s.onAccountChange(cleared);
    await s.logout({ fetch: gs.fetch });
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it("the server cache is wired to account changes", async () => {
    const { createServer } = await import("../../src/mcp/server.js");
    const { cache } = createServer();
    await saveExpired();
    await s.syncAccount();
    cache.set("grades", { a: 1 }, 60_000);
    await c.deleteStoredAuth();
    await s.syncAccount();
    expect(cache.size).toBe(0);
    cache.clear();
  });
});

describe("logout and the lock", () => {
  it("waits for a running sign-in, and reports AUTH_IN_PROGRESS if it never finishes", async () => {
    await saveExpired();
    await mkdir(c.lockPath(), { recursive: true });
    await writeFile(join(c.lockPath(), "owner.json"), JSON.stringify({ pid: process.pid, nonce: "peer" }));
    await expect(s.logout({ lockWaitMs: 300 })).rejects.toMatchObject({ code: "AUTH_IN_PROGRESS" });
    expect(await c.loadStoredAuth()).not.toBeNull();
  });

  it("exits 2 from the CLI and deletes nothing when a sign-in is in progress", async () => {
    vi.doMock("../../src/auth/lock.js", async (orig) => {
      const real = await orig<typeof import("../../src/auth/lock.js")>();
      return { ...real, withLock: (p: string, _w: number | undefined, f: () => Promise<unknown>) => real.withLock(p, 200, f) };
    });
    vi.resetModules();
    const cred = await import("../../src/auth/credentials.js");
    const { runCli } = await import("../../src/cli.js");
    await cred.saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "t" } });
    await mkdir(cred.lockPath(), { recursive: true });
    await writeFile(join(cred.lockPath(), "owner.json"), JSON.stringify({ pid: process.pid, nonce: "peer" }));
    let err = "";
    const code = await runCli(["logout"], {
      stdin: process.stdin,
      stdout: { write: () => true },
      stderr: { write: (t: string) => ((err += t), true) },
    });
    expect(code).toBe(2);
    expect(err).toContain("nothing was deleted");
    expect(await cred.loadStoredAuth()).not.toBeNull();
    vi.doUnmock("../../src/auth/lock.js");
    expect(cfg.dir()).toBeTruthy();
  });
});

describe("authStatus", () => {
  it("reports whether the session is live without logging in", async () => {
    await saveExpired();
    const gs = gradescope(["old"]);
    expect(await s.authStatus()).toMatchObject({ signedIn: true, sessionLive: null });
    expect(await s.authStatus({ verify: true, fetch: gs.fetch })).toMatchObject({ sessionLive: true });
    gs.live.length = 0;
    expect(await s.authStatus({ verify: true, fetch: gs.fetch })).toMatchObject({ sessionLive: false });
    expect(gs.logins()).toBe(0);
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await s.authStatus({ verify: true, fetch: offline })).toMatchObject({ sessionLive: null });
  });
});

describe("gradescopeFetch retry", () => {
  it("retries once on 401, and gives up after one retry", async () => {
    await saveExpired();
    let n = 0;
    const always401 = (async () => {
      n++;
      return new Response("no", { status: 401 });
    }) as unknown as typeof globalThis.fetch;
    const base = gradescope([]);
    const fetch = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/courses") ? always401(input, init) : base.fetch(input, init)) as typeof globalThis.fetch;
    const res = await gradescopeFetch("/courses", {}, { fetch });
    expect(res.status).toBe(401);
    expect(n).toBe(2);
    expect(base.logins()).toBe(1);
  });

  it("signed out in another process: AUTH_REQUIRED, no login attempt", async () => {
    await saveExpired();
    const gs = gradescope([]);
    await c.deleteStoredAuth();
    await expect(request(gs)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(gs.urls).toEqual([]);
  });
});
