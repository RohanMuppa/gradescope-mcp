import { describe, expect, it } from "vitest";

/**
 * Opt-in: talks to the real gradescope.com with the saved login (or GRADESCOPE_EMAIL and
 * GRADESCOPE_PASSWORD). Run with GRADESCOPE_LIVE=1. Never signs out, never sends a wrong password.
 */
describe.skipIf(process.env.GRADESCOPE_LIVE !== "1")("live gradescope.com", () => {
  it("the saved login reaches /account", async () => {
    const { gradescopeFetch } = await import("../../src/gradescope/client.js");
    const res = await gradescopeFetch("/account");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Student Courses");
    expect(html).toMatch(/href="\/courses\/\d+"/);
  });

  it("a bogus signed_token cookie gets 401, not a redirect", async () => {
    const res = await fetch("https://www.gradescope.com/account", {
      headers: { cookie: "signed_token=bogus" },
      redirect: "manual",
    });
    expect(res.status).toBe(401);
  });
});
