import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { safeName, uniqueName } from "../../src/download/names.js";
import { json } from "../helpers/fake-site.js";
import { connectFake } from "../helpers/harness.js";
import { accountPage, PDF_BYTES, studentCoursePage, submissionJson } from "../helpers/pages.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const routes = () => ({
  "GET /account": accountPage({ student: [{ term: "Fall 2026", courses: [{ id: "10", short: "CS", name: "Intro" }] }] }),
  "GET /courses/10": studentCoursePage([
    { courseId: "10", assignmentId: "100", name: "HW1", submissionId: "1000", score: "1 / 1" },
    { courseId: "10", assignmentId: "101", name: "HW2", submissionId: "1010", score: "1 / 1" },
  ]),
  "GET /courses/10/assignments/100/submissions/1000.json": json(JSON.parse(submissionJson({ paths: {} }))),
  "GET /courses/10/assignments/101/submissions/1010.json": json(JSON.parse(submissionJson({ paths: {} }))),
  "GET bucket.s3.amazonaws.com/tpl.pdf?sig=T": { body: PDF_BYTES },
  "GET bucket.s3.amazonaws.com/orig.pdf?sig=S": { body: PDF_BYTES },
});

describe("names", () => {
  it("makes safe single components", () => {
    expect(safeName("a/b\\c:d")).toBe("a b c d");
    expect(safeName("..")).toBe("Untitled");
    expect(safeName("CON")).toBe("CON_");
    expect(safeName("x".repeat(300)).length).toBeLessThanOrEqual(100);
    expect(safeName("   ")).toBe("Untitled");
  });
  it("numbers collisions case-insensitively", () => {
    expect(uniqueName("HW", ["hw", "HW (2)"])).toBe("HW (3)");
    expect(uniqueName("HW", [])).toBe("HW");
  });
});

describe("download_course_content tool", () => {
  it("is registered with a safe contract: not read-only, not destructive, idempotent", async () => {
    const { client } = await connectFake(routes());
    const tool = (await client.listTools()).tools.find((t) => t.name === "download_course_content")!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(tool.description).toMatch(/dryRun/);
    expect(tool.description).toMatch(/Never guess "all"/);
  });

  it("returns a validation error when no courses are named", async () => {
    const { call } = await connectFake(routes());
    expect((await call("download_course_content", {})).json.code).toBe("VALIDATION_ERROR");
  });

  it("dry run over MCP returns a plan and creates nothing", async () => {
    const { call, site } = await connectFake(routes());
    const res = await call("download_course_content", { term: "current", dryRun: "true" });
    expect(res.isError).toBe(false);
    expect(res.json.dryRun).toBe(true);
    expect(res.json.plan[0].assignments).toHaveLength(2);
    expect(site.calls.map((c) => c.path)).toEqual(["/account", "/courses/10"]);
  });

  it("sends progress notifications when the client asks for them", async () => {
    const { client, site } = await connectFake(routes());
    const dir = await mkdtemp(join(tmpdir(), "gstool-"));
    const target = join(dir, "out");
    const progress: Array<{ progress: number; total?: number; message?: string }> = [];
    const res = await client.callTool(
      { name: "download_course_content", arguments: { courseIds: ["10"], downloadPath: target, include: ["submission"] } },
      undefined,
      { onprogress: (p) => progress.push(p) }
    );
    expect(res.isError).not.toBe(true);
    expect(progress.map((p) => `${p.progress}/${p.total}`)).toEqual(["1/2", "2/2"]);
    expect(progress[0].message).toContain("HW1");
    expect(await readdir(target)).toContain("Fall 2026");
    expect(site.writes()).toHaveLength(0);
  });
});
