import { mkdtemp, readdir, readFile } from "node:fs/promises";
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

  it("saves a shared handout from the course list without opening the unsubmitted assignment", async () => {
    const { call, site } = await connectFake({
      ...routes(),
      "GET /courses/10": studentCoursePage([
        { courseId: "10", assignmentId: "105", name: "HW5", submitButton: true, templateUrl: "https://bucket.s3.amazonaws.com/tpl.pdf?sig=T" },
        { courseId: "10", assignmentId: "106", name: "Quiz", submitButton: true },
      ]),
    });
    const target = await mkdtemp(join(tmpdir(), "gs-handout-"));
    const args = { courseIds: ["10"], downloadPath: target, writeSummary: false };
    const listing = await call("list_assignments", { courseId: "10" });
    expect(JSON.stringify(listing.json)).not.toContain("sig=T");
    const first = await call("download_course_content", args);
    expect(first.json.counts.downloaded).toBe(1);
    expect(first.json.unsubmitted).toEqual([
      expect.objectContaining({ assignment: "HW5", handout: "downloaded" }),
      expect.objectContaining({ assignment: "Quiz", handout: "no_link" }),
    ]);
    expect(await readFile(join(target, "Fall 2026", "CS - Intro", "HW5", "Assignment.pdf"), "utf8")).toBe(Buffer.from(PDF_BYTES).toString("utf8"));
    expect(await readdir(target)).toEqual([".gradescope-sync.json", "Fall 2026"]);

    const again = await call("download_course_content", args);
    expect(again.json.counts).toMatchObject({ downloaded: 0, skipped: 1 });
    expect(site.calls.map((c) => c.path)).toEqual(["/courses/10", "/account", "/tpl.pdf?sig=T"]);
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
