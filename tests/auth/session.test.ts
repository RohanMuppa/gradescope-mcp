import { describe, it, expect } from "vitest";
import { loadStoredAuth, saveStoredAuth } from "../../src/auth/credentials.js";
import { authStatus, getSession, loginAndSave, logout } from "../../src/auth/session.js";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "../helpers/mock-gradescope.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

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

describe("getSession", () => {
  it("throws AUTH_REQUIRED with sign-in instructions when nothing is saved", async () => {
    const err = await getSession({ fetch: createMockGradescope().fetch }).catch((e) => e);
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.message).toContain("gradescope_login");
  });

  it("reuses a still-valid saved session without logging in again", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "old" } });
    const gs = createMockGradescope({ sessionValid: true });
    const session = await getSession({ fetch: gs.fetch });
    expect(session.cookieHeader).toBe("signed_token=old");
    expect(gs.calls.every((c) => !c.url.endsWith("/login"))).toBe(true);
  });

  it("logs in again with the saved password when the session expired", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "old" } });
    const session = await getSession({ fetch: createMockGradescope().fetch });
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
