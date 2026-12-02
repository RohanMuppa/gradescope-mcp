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

beforeEach(async () => {
  vi.resetModules();
  s = await import("../../src/auth/session.js");
  c = await import("../../src/auth/credentials.js");
});

/** Gradescope where only the listed signed_token values are live sessions. */
function gradescope(liveTokens: string[]) {
  const base = createMockGradescope();
  let logins = 0;
  let checks = 0;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/account")) {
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
  return { fetch, logins: () => logins, checks: () => checks, live: liveTokens };
}

async function saveExpired(email = GOOD_EMAIL, password = GOOD_PASSWORD) {
  await c.saveStoredAuth({ email, password, cookies: { signed_token: "old" } });
}

describe("single-flight", () => {
  it("N parallel getSession calls trigger one login", async () => {
    await saveExpired();
    const gs = gradescope([]);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => s.getSession({ fetch: gs.fetch }))
    );
    expect(gs.logins()).toBe(1);
    expect(new Set(results.map((r) => r.cookieHeader)).size).toBe(1);
    expect(results[0].cookies.signed_token).toBe("tok123");
  });

  it("trusts a just-checked session instead of asking Gradescope on every call", async () => {
    await saveExpired();
    const gs = gradescope([]);
    await s.getSession({ fetch: gs.fetch });
    const checksAfterFirst = gs.checks();
    gs.live.push("tok123");
    await s.getSession({ fetch: gs.fetch });
    await s.getSession({ fetch: gs.fetch });
    expect(gs.checks()).toBe(checksAfterFirst);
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
    const pending = s.getSession({ fetch: gs.fetch });
    await new Promise((r) => setTimeout(r, 250));
    await c.saveStoredAuth({
      email: GOOD_EMAIL,
      password: GOOD_PASSWORD,
      cookies: { signed_token: "fresh" },
    });
    const { rm } = await import("node:fs/promises");
    await rm(lockDir, { recursive: true });

    const session = await pending;
    expect(session.cookies.signed_token).toBe("fresh");
    expect(gs.logins()).toBe(0);
  });

  it("does not log in again when a peer's file was already refreshed", async () => {
    await saveExpired();
    const gs = gradescope(["fresh"]);
    await s.getSession({ fetch: gs.fetch }); // logs in once, memory + file hold tok123
    gs.live.length = 0;
    gs.live.push("fresh");
    await c.saveStoredAuth({
      email: GOOD_EMAIL,
      password: GOOD_PASSWORD,
      cookies: { signed_token: "fresh" },
    });
    const next = await s.getSession({ fetch: gs.fetch });
    expect(next.cookies.signed_token).toBe("fresh");
    expect(gs.logins()).toBe(1);
  });
});

describe("rejected saved password", () => {
  it("pauses automatic sign-in so processes don't hammer Gradescope", async () => {
    await saveExpired(GOOD_EMAIL, "changed-password");
    const gs = gradescope([]);
    const first = await s.getSession({ fetch: gs.fetch }).catch((e) => e);
    expect(first.code).toBe("INVALID_CREDENTIALS");
    expect(first.message).toContain("gradescope_login");
    const loginsAfterFirst = gs.logins();
    const second = await s.getSession({ fetch: gs.fetch }).catch((e) => e);
    expect(second.code).toBe("INVALID_CREDENTIALS");
    expect(gs.logins()).toBe(loginsAfterFirst);
  });

  it("an explicit gradescope_login clears the pause", async () => {
    await saveExpired(GOOD_EMAIL, "changed-password");
    const gs = gradescope([]);
    await s.getSession({ fetch: gs.fetch }).catch(() => {});
    await s.loginAndSave(GOOD_EMAIL, GOOD_PASSWORD, { fetch: gs.fetch });
    gs.live.push("tok123");
    expect((await s.getSession({ fetch: gs.fetch })).cookies.signed_token).toBe("tok123");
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
