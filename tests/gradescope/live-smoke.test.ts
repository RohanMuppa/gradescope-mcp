import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

/**
 * Opt-in: talks to the real gradescope.com with the saved login (or GRADESCOPE_EMAIL and
 * GRADESCOPE_PASSWORD). Run with GRADESCOPE_LIVE=1. Read-only: GET requests only, about four in total,
 * never signs out, never sends a wrong password, never opens an assignment that has no submission.
 * Assertions never print account data.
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

  it("list_courses, list_assignments and a download dry run work on the real site", async () => {
    const { createServer } = await import("../../src/mcp/server.js");
    const { server } = createServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "live", version: "1" }, { capabilities: {} });
    await Promise.all([client.connect(ct), server.connect(st)]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await client.callTool({ name, arguments: args });
      return { isError: res.isError === true, json: JSON.parse((res.content as Array<{ text: string }>)[0].text) };
    };

    const courses = await call("list_courses", { role: "student", includeInactive: false });
    expect(courses.isError).toBe(false);
    expect(courses.json.count).toBeGreaterThan(0);
    const courseId: string = courses.json.terms[0].courses[0].courseId;

    const assignments = await call("list_assignments", { courseId });
    expect(assignments.isError).toBe(false);
    expect(assignments.json.role).toBe("student");
    expect(assignments.json.count).toBeGreaterThan(0);

    const dry = await call("download_course_content", { courseIds: [courseId], dryRun: true });
    expect(dry.isError).toBe(false);
    expect(dry.json.dryRun).toBe(true);
    expect(dry.json.plan.length).toBe(1);
    expect(dry.json.plan[0].assignments.length).toBe(assignments.json.count);
  }, 60_000);
});
