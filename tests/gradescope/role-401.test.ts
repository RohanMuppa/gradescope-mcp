import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSite, roleDenied, signInFake } from "../helpers/fake-site.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

let client: typeof import("../../src/gradescope/client.js");

beforeEach(async () => {
  vi.resetModules();
  client = await import("../../src/gradescope/client.js");
  await signInFake();
});

describe("role 401 versus session 401", () => {
  it("a student hitting a staff route gets the 401 back with no re-login", async () => {
    const site = createFakeSite({ "GET /courses/1/assignments": roleDenied });
    const res = await client.gradescopeFetch("/courses/1/assignments", {}, { fetch: site.fetch });
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("not authorized");
    expect(site.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /courses/1/assignments"]);
  });

  it("a plain 401 still triggers a re-login attempt", async () => {
    const site = createFakeSite({});
    const bare = (async (input: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(input)).pathname === "/courses/1") return new Response("no", { status: 401 });
      return site.fetch(input, init);
    }) as typeof fetch;
    await client.gradescopeFetch("/courses/1", {}, { fetch: bare }).catch(() => undefined);
    expect(site.calls.some((c) => c.path === "/login" && c.method === "GET")).toBe(true);
  });

  it("a 401 that says you must be logged in is a session problem, not a role problem", async () => {
    const res = new Response(JSON.stringify({ warning: "You must be logged in to access this page." }), { status: 401 });
    expect(await client.isRoleDenied(res)).toBe(false);
  });
});
