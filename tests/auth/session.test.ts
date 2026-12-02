import { beforeEach, describe, it, expect } from "vitest";
import { loadStoredAuth, saveStoredAuth } from "../../src/auth/credentials.js";
import { authStatus, dropSessionMemory, getSession, loginAndSave, refreshSession, logout, logoutMessage } from "../../src/auth/session.js";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "../helpers/mock-gradescope.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();
beforeEach(() => dropSessionMemory());

describe("loginAndSave", () => {
  it("saves only after Gradescope accepts the login", async () => {
    const gs = createMockGradescope();
    await expect(loginAndSave(GOOD_EMAIL, "nope", { fetch: gs.fetch })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(await loadStoredAuth()).toBeNull();

    await loginAndSave(` ${GOOD_EMAIL} `, GOOD_PASSWORD, { fetch: gs.fetch });
    const saved = await loadStoredAuth();
    expect(saved).toMatchObject({ email: GOOD_EMAIL, password: GOOD_PASSWORD });
    expect(saved?.cookies.signed_token).toBe("tok123");
  });
});

describe("authStatus and logout", () => {
  it("reports state without the password, then logout clears it", async () => {
    expect(await authStatus()).toMatchObject({ signedIn: false, email: null });
    await loginAndSave(GOOD_EMAIL, GOOD_PASSWORD, { fetch: createMockGradescope().fetch });
    const status = await authStatus();
    expect(status).toMatchObject({ signedIn: true, email: GOOD_EMAIL, source: "file" });
    expect(JSON.stringify(status)).not.toContain(GOOD_PASSWORD);
    expect((await logout()).removed).toBe(true);
    expect((await authStatus()).signedIn).toBe(false);
  });
});

describe("logout", () => {
  it("ends the session on gradescope.com with the saved cookies, then deletes the file", async () => {
    const gs = createMockGradescope();
    await loginAndSave(GOOD_EMAIL, GOOD_PASSWORD, { fetch: gs.fetch });
    const r = await logout({ fetch: gs.fetch });
    const call = gs.calls.find((c) => c.url.endsWith("/logout"));
    expect(new Headers(call?.init?.headers).get("cookie")).toContain("signed_token=tok123");
    expect(r).toMatchObject({ removed: true, serverSignedOut: true, envStillSet: false });
    expect(await loadStoredAuth()).toBeNull();
    expect(logoutMessage(r)).toMatch(/^Signed out/);
  });

  it("still deletes the saved login when Gradescope can't be reached", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "t" } });
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const r = await logout({ fetch: offline });
    expect(r).toMatchObject({ removed: true, serverSignedOut: false });
    expect(await loadStoredAuth()).toBeNull();
  });

  it("is safe to run when nobody is signed in, and makes no network call", async () => {
    const gs = createMockGradescope();
    const r = await logout({ fetch: gs.fetch });
    expect(r.removed).toBe(false);
    expect(gs.calls).toHaveLength(0);
    expect(logoutMessage(r)).toMatch(/weren't signed in/);
  });

  it("says the user is still signed in when env vars provide the login", async () => {
    process.env.GRADESCOPE_EMAIL = GOOD_EMAIL;
    process.env.GRADESCOPE_PASSWORD = GOOD_PASSWORD;
    const r = await logout({ fetch: createMockGradescope().fetch });
    expect(r.envStillSet).toBe(true);
    expect(logoutMessage(r)).toContain("still signed in");
    expect(logoutMessage(r)).not.toContain(GOOD_PASSWORD);
  });
});

describe("getSession", () => {
  it("throws AUTH_REQUIRED with sign-in instructions when nothing is saved", async () => {
    const err = await getSession({ fetch: createMockGradescope().fetch }).catch((e) => e);
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.message).toContain("gradescope_login");
  });

  it("reuses the saved session with no network call", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "old" } });
    const gs = createMockGradescope({ liveTokens: ["old"] });
    const session = await getSession({ fetch: gs.fetch });
    expect(session.cookieHeader).toBe("signed_token=old");
    expect(gs.calls).toHaveLength(0);
  });

  it("logs in again with the saved password when Gradescope rejected the session", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "old" } });
    const rejected = await getSession();
    const session = await refreshSession(rejected, { fetch: createMockGradescope().fetch });
    expect(session.cookies.signed_token).toBe("tok123");
    expect((await loadStoredAuth())?.cookies.signed_token).toBe("tok123");
  });

  it("uses env credentials without writing a file", async () => {
    process.env.GRADESCOPE_EMAIL = GOOD_EMAIL;
    process.env.GRADESCOPE_PASSWORD = GOOD_PASSWORD;
    const session = await getSession({ fetch: createMockGradescope().fetch });
    expect(session.email).toBe(GOOD_EMAIL);
    expect(await loadStoredAuth()).toBeNull();
    expect(await authStatus()).toMatchObject({ source: "env" });
  });
});
