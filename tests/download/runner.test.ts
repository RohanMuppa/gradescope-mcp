import { mkdir, mkdtemp, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { deleteStoredAuth } from "../../src/auth/credentials.js";
import { noLimit, type GsContext } from "../../src/gradescope/api.js";
import { resolveRoot } from "../../src/download/files.js";
import { runDownload, type DownloadOptions } from "../../src/download/runner.js";
import { TTLCache } from "../../src/utils/cache.js";
import { createFakeSite, json, signInFake, type Handler } from "../helpers/fake-site.js";
import { accountPage, PDF_BYTES, staffAssignmentsPage, studentCoursePage, submissionJson } from "../helpers/pages.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const S3 = "https://bucket.s3.amazonaws.com";
const account = accountPage({
  staff: [{ term: "Fall 2026", courses: [{ id: "900", short: "STAFF", name: "Teaching" }] }],
  student: [
    { term: "Fall 2026", courses: [{ id: "10", short: "CS 101", name: "Intro" }, { id: "20", short: "MA 1", name: "Math" }] },
  ],
  older: [{ term: "Spring 2025", courses: [{ id: "30", short: "OLD", name: "Older" }] }],
});

const rows = (score: string) => [
  { courseId: "10", assignmentId: "100", name: "HW 1", submissionId: "1000", score, due: "2026-09-08 23:59:00 -0400" },
  { courseId: "10", assignmentId: "101", name: "Quiz", submitButton: true },
  { courseId: "10", assignmentId: "102", name: "HW 2", submissionId: "1010", statusText: "Submitted" },
  { courseId: "10", assignmentId: "103", name: "Code", submissionId: "1020", score: "5.0 / 5.0" },
];

function routes(score = "8.5 / 10.0"): Record<string, Handler> {
  const code = submissionJson({
    pdf_attachment: undefined,
    paths: {},
    text_files: [
      { file: { url: `${S3}/main.py?sig=1`, filename: "main.py" } },
      { file: { url: `${S3}/util.py?sig=2`, filename: "util.py" } },
    ],
    autograder_results: { tests: [{ name: "t1", status: "passed", score: "1", max_score: "1" }] },
    assignment: { id: 103, total_points: "5.0" },
  });
  return {
    "GET /account": account,
    "GET /courses/10": studentCoursePage(rows(score)),
    "GET /courses/20": studentCoursePage([{ courseId: "20", assignmentId: "200", name: "Pset", submissionId: "2000", score: "1 / 1" }]),
    "GET /courses/900": staffAssignmentsPage([{ id: "21", title: "Staff HW" }]),
    "GET /courses/900/assignments": staffAssignmentsPage([{ id: "21", title: "Staff HW" }]),
    "GET /courses/10/assignments/100/submissions/1000.json": json(JSON.parse(submissionJson({ assignment_submission: { id: 1000, score: score.split(" ")[0], export_allowed: true, status: "processed" }, paths: { graded_pdf_path: "/courses/10/assignments/100/submissions/1000.pdf" } }))),
    "GET /courses/10/assignments/102/submissions/1010.json": json(JSON.parse(submissionJson({ grades_visible: false, template_url: undefined, assignment: { id: 102, total_points: "10.0" } }))),
    "GET /courses/10/assignments/103/submissions/1020.json": json(JSON.parse(code)),
    "GET /courses/20/assignments/200/submissions/2000.json": json(JSON.parse(submissionJson({ assignment: { id: 200, total_points: "1" }, paths: {} }))),
    "GET /courses/10/assignments/100/submissions/1000.pdf": { body: PDF_BYTES, headers: { "content-type": "application/pdf" } },
    "GET bucket.s3.amazonaws.com/tpl.pdf?sig=T": { body: PDF_BYTES, headers: { "content-type": "application/pdf" } },
    "GET bucket.s3.amazonaws.com/orig.pdf?sig=S": { body: PDF_BYTES, headers: { "content-type": "application/pdf" } },
    "GET bucket.s3.amazonaws.com/main.py?sig=1": { body: "print(1)\n" },
    "GET bucket.s3.amazonaws.com/util.py?sig=2": { body: "x = 2\n" },
  };
}

let home = "";
let root = "";
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "gsdl-"));
  root = join(home, "Downloads", "Gradescope");
  await signInFake();
});

function ctxFor(site: ReturnType<typeof createFakeSite>): GsContext {
  return { fetch: site.fetch, cache: new TTLCache(), limiter: noLimit, sleep: async () => undefined };
}

const base = (over: Partial<DownloadOptions> = {}): DownloadOptions => ({
  courseIds: ["10"],
  include: ["assignment_pdf", "submission", "graded_copy", "score_and_rubric", "autograder"],
  downloadPath: root,
  existing: "skip",
  dryRun: false,
  maxFiles: 500,
  maxMinutes: 8,
  maxTotalMB: 2048,
  ...over,
});

const run = (site: ReturnType<typeof createFakeSite>, opts: Partial<DownloadOptions> = {}, extra: Partial<Parameters<typeof runDownload>[1]> = {}) =>
  runDownload(base(opts), { ctx: ctxFor(site), home, ...extra });

const tree = async (dir: string, prefix = ""): Promise<string[]> => {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...(await tree(join(dir, e.name), `${prefix}${e.name}/`)));
    else out.push(`${prefix}${e.name}`);
  }
  return out.sort();
};

describe("dry run", () => {
  it("plans without creating folders or opening any submission", async () => {
    const site = createFakeSite(routes());
    const res = await run(site, { dryRun: true });
    expect(res.dryRun).toBe(true);
    expect(res.plan?.[0].assignments.map((a) => a.action.split(":")[0])).toEqual(["will check assignment_pdf, submission, graded_copy, score_and_rubric, autograder", "skipped", "will check assignment_pdf, submission, graded_copy, score_and_rubric, autograder", "will check assignment_pdf, submission, graded_copy, score_and_rubric, autograder"]);
    expect(site.calls.map((c) => c.path)).toEqual(["/account", "/courses/10"]);
    await expect(stat(root)).rejects.toThrow();
    expect(res.summary).toMatch(/^Dry run/);
  });

  it("refuses to run with no course selector", async () => {
    const site = createFakeSite(routes());
    await expect(run(site, { courseIds: undefined })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("a full run", () => {
  it("saves the layout, never opens the submit-button row, and sends no cookies to storage", async () => {
    const site = createFakeSite(routes());
    const res = await run(site);
    expect(await tree(root)).toEqual([
      ".gradescope-sync.json",
      "Fall 2026/CS 101 - Intro/Code/Autograder output.md",
      "Fall 2026/CS 101 - Intro/Code/My submission/main.py",
      "Fall 2026/CS 101 - Intro/Code/My submission/util.py",
      "Fall 2026/CS 101 - Intro/Code/Score and rubric.md",
      "Fall 2026/CS 101 - Intro/HW 1/Assignment.pdf",
      "Fall 2026/CS 101 - Intro/HW 1/Graded copy.pdf",
      "Fall 2026/CS 101 - Intro/HW 1/My submission.pdf",
      "Fall 2026/CS 101 - Intro/HW 1/Score and rubric.md",
      "Fall 2026/CS 101 - Intro/HW 2/My submission.pdf",
      "Gradescope download summary.json",
      "Gradescope download summary.md",
    ]);
    expect(res.counts).toMatchObject({ courses: 1, assignments: 4, pending: 2, failed: 0 });
    expect(res.stopped).toBeUndefined();
    expect(site.calls.some((c) => c.path.includes("assignments/101"))).toBe(false);
    for (const c of site.calls.filter((c) => c.host !== "www.gradescope.com")) {
      expect(c.headers.get("cookie")).toBeNull();
    }
    if (process.platform !== "win32") expect((await stat(join(root, ".gradescope-sync.json"))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(root, "Fall 2026/CS 101 - Intro/HW 1/Graded copy.pdf"))).toEqual(Buffer.from(PDF_BYTES));
    const md = await readFile(join(root, "Fall 2026/CS 101 - Intro/HW 1/Score and rubric.md"), "utf8");
    expect(md).toContain("Score: 8.5 / 10");
    expect(md).toContain("[x] Missing step (-1.5)");
    const summary = await readFile(join(root, "Gradescope download summary.md"), "utf8");
    expect(summary).toContain("HW 2: ");
    expect(summary).toContain("waiting: grades not released");
    expect(res.summaryFile).toBe(join(root, "Gradescope download summary.md"));
  });

  it("unreleased grades are recorded as waiting, never as a zero score file", async () => {
    const site = createFakeSite(routes());
    await run(site);
    const files = await tree(join(root, "Fall 2026/CS 101 - Intro/HW 2"));
    expect(files).toEqual(["My submission.pdf"]);
  });

  it("reports progress per assignment", async () => {
    const site = createFakeSite(routes());
    const seen: string[] = [];
    await run(site, {}, { onProgress: (p) => seen.push(`${p.done}/${p.total}`) });
    expect(seen).toEqual(["1/3", "2/3", "3/3"]);
  });

  it("a second run skips everything saved and only re-checks the pending assignment", async () => {
    const site = createFakeSite(routes());
    await run(site);
    const second = createFakeSite(routes());
    const res = await run(second);
    expect(second.calls.map((c) => c.path)).toEqual(["/account", "/courses/10", "/courses/10/assignments/102/submissions/1010.json?content=react"]);
    expect(res.counts.downloaded).toBe(0);
    expect(res.counts.pending).toBe(2);
  });

  it("a fully saved course costs two requests on re-run", async () => {
    const r = routes();
    r["GET /courses/10"] = studentCoursePage(rows("8.5 / 10.0").filter((x) => x.assignmentId !== "102"));
    const site = createFakeSite(r);
    await run(site);
    const second = createFakeSite(r);
    await run(second);
    expect(second.calls.map((c) => c.path)).toEqual(["/account", "/courses/10"]);
  });

  it("a re-run reports the same not-available items, not them as already saved", async () => {
    const r = routes();
    r["GET /courses/10"] = studentCoursePage(rows("8.5 / 10.0").filter((x) => x.assignmentId !== "102"));
    const first = await run(createFakeSite(r));
    const second = await run(createFakeSite(r));
    expect(first.counts.not_available).toBeGreaterThan(0);
    expect(second.counts.not_available).toBe(first.counts.not_available);
    expect(second.counts.skipped).toBe(first.counts.downloaded);
  });
});

describe("never overwrites the user's work", () => {
  const hw1 = () => join(root, "Fall 2026/CS 101 - Intro/HW 1");

  it("a file already at a planned name that we did not write is left alone", async () => {
    await mkdir(hw1(), { recursive: true });
    await writeFile(join(hw1(), "Assignment.pdf"), "my notes");
    const site = createFakeSite(routes());
    await run(site);
    expect(await readFile(join(hw1(), "Assignment.pdf"), "utf8")).toBe("my notes");
    expect(site.calls.some((c) => c.path.startsWith("/tpl.pdf"))).toBe(false);
  });

  it("untouched score and graded files refresh when the score changes; an edited one is kept", async () => {
    await run(createFakeSite(routes("8.5 / 10.0")));
    await writeFile(join(hw1(), "Graded copy.pdf"), "%PDF-annotated by me");
    const res = await run(createFakeSite(routes("9.0 / 10.0")));
    expect(await readFile(join(hw1(), "Score and rubric.md"), "utf8")).toContain("Score: 9 / 10");
    expect(await readFile(join(hw1(), "Graded copy.pdf"), "utf8")).toBe("%PDF-annotated by me");
    expect(res.counts.refreshed).toBeGreaterThanOrEqual(1);
    expect(await tree(hw1())).not.toContain("Graded copy (1).pdf");
  });

  it("keep_both saves the new graded copy next to the edited one", async () => {
    await run(createFakeSite(routes("8.5 / 10.0")));
    await writeFile(join(hw1(), "Graded copy.pdf"), "%PDF-annotated by me");
    await run(createFakeSite(routes("9.0 / 10.0")), { existing: "keep_both" });
    expect(await readFile(join(hw1(), "Graded copy.pdf"), "utf8")).toBe("%PDF-annotated by me");
    expect(await readFile(join(hw1(), "Graded copy (1).pdf"))).toEqual(Buffer.from(PDF_BYTES));
  });

  it("a touched file is detected by mtime even when the size is the same", async () => {
    await run(createFakeSite(routes("8.5 / 10.0")));
    const p = join(hw1(), "Score and rubric.md");
    const before = await readFile(p, "utf8");
    await writeFile(p, before.replace("8.5", "9.9"));
    await utimes(p, new Date(), new Date(Date.now() + 60_000));
    await run(createFakeSite(routes("9.0 / 10.0")));
    expect(await readFile(p, "utf8")).toContain("9.9");
  });
});

describe("failures are per item", () => {
  it("a storage 500 and a logged-out HTML page in place of a PDF fail only those items", async () => {
    const r = routes();
    r["GET bucket.s3.amazonaws.com/tpl.pdf?sig=T"] = { status: 500, body: "boom" };
    r["GET /courses/10/assignments/100/submissions/1000.pdf"] = { body: "<html>Log in</html>", headers: { "content-type": "text/html" } };
    const site = createFakeSite(r);
    const res = await run(site);
    expect(res.counts.failed).toBe(2);
    expect(res.problems.map((p) => p.what).sort()).toEqual(["save assignment pdf", "save graded copy"]);
    const files = await tree(join(root, "Fall 2026/CS 101 - Intro/HW 1"));
    expect(files).toEqual(["My submission.pdf", "Score and rubric.md"]);
    expect((await tree(root)).some((f) => f.endsWith(".part"))).toBe(false);
    expect(await tree(join(root, "Fall 2026/CS 101 - Intro/Code"))).toContain("Autograder output.md");
    const again = await run(createFakeSite(routes()));
    expect(await tree(join(root, "Fall 2026/CS 101 - Intro/HW 1"))).toEqual(["Assignment.pdf", "Graded copy.pdf", "My submission.pdf", "Score and rubric.md"]);
    expect(again.counts.failed).toBe(0);
  });

  it("a submission that cannot be read is a problem and the next assignment still runs", async () => {
    const r = routes();
    r["GET /courses/10/assignments/100/submissions/1000.json"] = { status: 404, body: "gone" };
    const res = await run(createFakeSite(r));
    expect(res.problems[0]).toMatchObject({ assignment: "HW 1", what: "open submission" });
    expect(await tree(join(root, "Fall 2026/CS 101 - Intro/Code"))).toContain("My submission/main.py");
  });

  it("a download from a host outside the allowlist is refused", async () => {
    const r = routes();
    r["GET /courses/10/assignments/100/submissions/1000.json"] = json(JSON.parse(submissionJson({ pdf_attachment: { url: "https://evil.example.org/x.pdf", filename: "x.pdf", page_count: 1 } })));
    const site = createFakeSite(r);
    const res = await run(site);
    expect(res.problems.some((p) => /unexpected host/.test(p.reason))).toBe(true);
    expect(site.calls.some((c) => c.host === "evil.example.org")).toBe(false);
  });

  it("a lost sign-in stops the run, keeps what was saved, and reports the rest as not attempted", async () => {
    const r = routes();
    r["GET /courses/10/assignments/100/submissions/1000.json"] = async () => {
      await deleteStoredAuth();
      return new Response(submissionJson(), { status: 200, headers: { "content-type": "application/json" } });
    };
    const res = await run(createFakeSite(r));
    expect(res.stopped).toBe("auth");
    expect(res.counts.not_attempted).toBe(3);
    expect(res.summary).toMatch(/sign-in was lost/);
    expect(await tree(join(root, "Fall 2026/CS 101 - Intro/HW 1"))).toContain("My submission.pdf");
    expect(await stat(join(root, "Gradescope download summary.md"))).toBeTruthy();
  });
});

describe("caps and selection", () => {
  it("maxFiles stops cleanly and a re-run continues where it stopped", async () => {
    const first = await run(createFakeSite(routes()), { maxFiles: 3 });
    expect(first.stopped).toBe("max_files");
    expect(first.counts.not_attempted).toBeGreaterThan(0);
    const second = await run(createFakeSite(routes()));
    expect(second.stopped).toBeUndefined();
    expect((await tree(root)).filter((f) => f.endsWith(".pdf") || f.endsWith(".md") || f.endsWith(".py")).length).toBeGreaterThan(8);
  });

  it("maxMinutes stops with a fake clock", async () => {
    let t = 0;
    const res = await run(createFakeSite(routes()), { maxMinutes: 1 }, { now: () => (t += 40_000) });
    expect(res.stopped).toBe("deadline");
  });

  it("term and allCourses select, staff courses are skipped and reported unless asked for", async () => {
    const site = createFakeSite(routes());
    const res = await run(site, { courseIds: undefined, term: "Fall 2026", dryRun: true });
    expect(res.counts.courses).toBe(2);
    expect(res.skippedCourses).toEqual([expect.objectContaining({ courseId: "900", reason: expect.stringContaining("includeStaffCourses") })]);
    const all = await run(createFakeSite(routes()), { courseIds: undefined, allCourses: true, dryRun: true });
    expect(all.skippedCourses.map((s) => s.courseId)).toContain("900");
    const withStaff = await run(createFakeSite(routes()), { courseIds: ["900"], includeStaffCourses: true });
    expect(await tree(join(root, "Fall 2026/STAFF - Teaching"))).toEqual(["Assignments.md"]);
    expect(withStaff.skippedCourses).toEqual([]);
  });

  it("an unknown course id is reported, not fatal", async () => {
    const res = await run(createFakeSite(routes()), { courseIds: ["10", "999"], dryRun: true });
    expect(res.skippedCourses).toEqual([{ courseId: "999", reason: "not one of your courses" }]);
    expect(res.counts.courses).toBe(1);
  });

  it("two runs into the same folder at once are refused", async () => {
    const site = createFakeSite(routes());
    const [a, b] = await Promise.allSettled([run(site), run(createFakeSite(routes()))]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual(["fulfilled", "rejected"]);
  });
});

describe("destination safety", () => {
  it("refuses the home folder, hidden folders, system folders and relative paths", async () => {
    const site = createFakeSite(routes());
    const systemFolder = process.platform === "win32" ? "C:\\Windows\\gs" : "/etc/gs";
    const driveRoot = process.platform === "win32" ? "C:\\" : "/";
    for (const bad of [home, join(home, ".ssh"), join(home, ".config", "x"), systemFolder, driveRoot, "relative/path"]) {
      await expect(run(site, { downloadPath: bad, dryRun: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(site.calls).toHaveLength(0);
  });

  it("applies the same rules to Windows paths on every OS", () => {
    const winHome = "C:\\Users\\Rohan";
    const bad = [
      winHome, "c:\\users\\rohan\\", "C:\\", "D:/", `${winHome}\\.ssh`, `${winHome}\\.config\\x`,
      "C:\\Windows", "c:\\WINDOWS\\System32", "C:\\Program Files\\x", "C:\\Program Files (x86)\\x", "C:\\ProgramData\\x",
      "\\\\server\\share", "\\\\?\\C:\\Windows", "\\etc\\gs", "/etc/gs", "relative\\path", "..\\x",
    ];
    for (const b of bad) expect(() => resolveRoot(b, winHome, win32), b).toThrowError(/absolute folder path|Will not save/);
    for (const ok of [`${winHome}\\Downloads\\Gradescope`, "D:\\Gradescope", "\\\\server\\share\\gs", "C:\\Users\\Other\\Gradescope"]) {
      expect(resolveRoot(ok, winHome, win32), ok).toBe(win32.resolve(ok));
    }
    expect(resolveRoot(undefined, winHome, win32)).toBe(`${winHome}\\Downloads\\Gradescope`);
  });

  it("weird remote names stay inside the folder", async () => {
    const r = routes();
    r["GET /courses/10"] = studentCoursePage([{ courseId: "10", assignmentId: "100", name: "../../etc/passwd: CON", submissionId: "1000", score: "1 / 1" }]);
    await run(createFakeSite(r));
    const files = await tree(root);
    expect(files.every((f) => !f.includes(".."))).toBe(true);
    expect(files.some((f) => f.startsWith("Fall 2026/CS 101 - Intro/etc passwd CON/"))).toBe(true);
  });
});
