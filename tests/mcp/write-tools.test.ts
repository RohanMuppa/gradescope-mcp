import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { json, roleDenied } from "../helpers/fake-site.js";
import { connectFake } from "../helpers/harness.js";
import {
  accountPage,
  editAssignmentPage,
  extensionsPage,
  staffAssignmentsPage,
  studentCoursePage,
} from "../helpers/pages.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const account = accountPage({
  staff: [{ term: "Fall 2026", courses: [{ id: "900", short: "S", name: "Teaching" }] }],
  student: [{ term: "Fall 2026", courses: [{ id: "10", short: "CS1", name: "Intro" }] }],
});
const studentPage = studentCoursePage([
  { courseId: "10", assignmentId: "100", name: "Project", submitButton: true, due: "2026-09-08 23:59:00 -0400" },
  { courseId: "10", assignmentId: "101", name: "Done", submissionId: "1010", score: "1 / 1" },
]);

async function tmpFile(name: string, text = "print('hi')\n") {
  const dir = await mkdtemp(join(tmpdir(), "gsup-"));
  const path = join(dir, name);
  await writeFile(path, text);
  return path;
}

const location = (to: string) => ({ status: 302, headers: { location: `https://www.gradescope.com${to}` } });

describe("upload_submission", () => {
  const base = () => ({
    "GET /account": account,
    "GET /courses/10": studentPage,
    "GET /courses/900": staffAssignmentsPage([{ id: "21", title: "x" }]),
    "GET /courses/900/assignments": staffAssignmentsPage([{ id: "21", title: "x" }]),
    "POST /courses/10/assignments/100/submissions": location("/courses/10/assignments/100/submissions/555"),
  });

  it("without confirm it only previews: no POST, no CSRF fetch", async () => {
    const { call, site } = await connectFake(base());
    const file = await tmpFile("main.py");
    const res = await call("upload_submission", { courseId: "10", assignmentId: "100", files: [file] });
    expect(res.json).toMatchObject({ changed: false, preview: { assignment: "Project", files: [{ name: "main.py" }], alreadySubmitted: false } });
    expect(site.writes()).toHaveLength(0);
    expect(site.calls.map((c) => c.path)).toEqual(["/courses/10"]);
  });

  it("confirm false as the string 'false' is also a preview", async () => {
    const { call, site } = await connectFake(base());
    const file = await tmpFile("main.py");
    await call("upload_submission", { courseId: "10", assignmentId: "100", files: [file], confirm: "false" });
    expect(site.writes()).toHaveLength(0);
  });

  it("with confirm it posts a multipart form with the token and files and reports the new submission", async () => {
    const { call, site } = await connectFake(base());
    const file = await tmpFile("main.py", "x = 1\n");
    const res = await call("upload_submission", { courseId: "10", assignmentId: "100", files: [file], confirm: true });
    expect(res.json).toMatchObject({ changed: true, submissionId: "555" });
    const [write] = site.writes();
    expect(write.path).toBe("/courses/10/assignments/100/submissions");
    const form = write.body as FormData;
    expect(form.get("authenticity_token")).toBe("CSRF-TOKEN-1");
    expect(form.get("submission[method]")).toBe("upload");
    const sent = form.getAll("submission[files][]")[0] as File;
    expect(sent.name).toBe("main.py");
    expect(await sent.text()).toBe("x = 1\n");
  });

  it("a redirect back to the course page means rejected", async () => {
    const { call } = await connectFake({ ...base(), "POST /courses/10/assignments/100/submissions": location("/courses/10") });
    const file = await tmpFile("main.py");
    const res = await call("upload_submission", { courseId: "10", assignmentId: "100", files: [file], confirm: true });
    expect(res.isError).toBe(true);
    expect(res.json.message).toMatch(/did not accept/);
  });

  it("rejects relative paths, missing files, unknown assignments and staff courses without writing", async () => {
    const { call, site } = await connectFake(base());
    const file = await tmpFile("a.py");
    expect((await call("upload_submission", { courseId: "10", assignmentId: "100", files: ["a.py"], confirm: true })).json.code).toBe("VALIDATION_ERROR");
    expect((await call("upload_submission", { courseId: "10", assignmentId: "100", files: ["/nope/none.py"], confirm: true })).json.code).toBe("VALIDATION_ERROR");
    expect((await call("upload_submission", { courseId: "10", assignmentId: "555", files: [file], confirm: true })).json.code).toBe("NOT_FOUND");
    expect((await call("upload_submission", { courseId: "900", assignmentId: "21", files: [file], confirm: true })).json.code).toBe("VALIDATION_ERROR");
    expect(site.writes()).toHaveLength(0);
  });
});

describe("update_extension", () => {
  const students = [
    { id: 11, email: "ada@example.test", name: "Ada L" },
    { id: 12, email: "grace@example.test", name: "Grace H" },
  ];
  const base = () => ({
    "GET /courses/900/assignments/21/extensions": extensionsPage([{ userId: "11", name: "Ada L", due: "2026-10-05T03:59:00Z" }], students),
    "POST /courses/900/assignments/21/extensions": json({ ok: true }),
  });

  it("previews old and new dates and changes nothing without confirm", async () => {
    const { call, site } = await connectFake(base());
    const res = await call("update_extension", { courseId: "900", assignmentId: "21", studentEmail: "ada@example.test", dueDate: "2026-10-05T23:59" });
    expect(res.json.changed).toBe(false);
    expect(res.json.preview.student).toBe("Ada L");
    expect(res.json.preview.currentExtension.due).toEqual({ utc: "2026-10-05T03:59:00Z", local: "2026-10-04T23:59" });
    expect(res.json.preview.newExtension.due_date).toEqual({ utc: "2026-10-06T03:59:00Z", local: "2026-10-05T23:59" });
    expect(site.writes()).toHaveLength(0);
  });

  it("with confirm it posts the UTC override JSON with the page's token", async () => {
    const { call, site } = await connectFake(base());
    const res = await call("update_extension", {
      courseId: "900", assignmentId: "21", userId: "12", dueDate: "2026-10-05T23:59", lateDueDate: "2026-10-07T23:59", confirm: true,
    });
    expect(res.json).toMatchObject({ changed: true });
    const [w] = site.writes();
    expect(JSON.parse(w.body as string)).toEqual({
      override: { user_id: "12", settings: { visible: true, due_date: { type: "absolute", value: "2026-10-06T03:59:00Z" }, hard_due_date: { type: "absolute", value: "2026-10-08T03:59:00Z" } } },
    });
    expect(w.headers.get("x-csrf-token")).toBe("CSRF-TOKEN-1");
  });

  it("validates input before any write", async () => {
    const { call, site } = await connectFake(base());
    const bad = (args: Record<string, unknown>) => call("update_extension", { courseId: "900", assignmentId: "21", confirm: true, ...args });
    expect((await bad({ userId: "11" })).json.code).toBe("VALIDATION_ERROR");
    expect((await bad({ dueDate: "2026-10-05T23:59" })).json.code).toBe("VALIDATION_ERROR");
    expect((await bad({ userId: "11", dueDate: "tomorrow-ish" })).json.message).toMatch(/Not a date/);
    expect((await bad({ userId: "11", dueDate: "2026-10-05T23:59", lateDueDate: "2026-10-01T00:00" })).json.message).toMatch(/order/);
    expect((await bad({ studentEmail: "nobody@x.test", dueDate: "2026-10-05T23:59" })).json.code).toBe("NOT_FOUND");
    expect(site.writes()).toHaveLength(0);
  });

  it("a student gets NOT_AUTHORIZED and nothing is written", async () => {
    const { call, site } = await connectFake({ "GET /courses/10/assignments/21/extensions": roleDenied });
    const res = await call("update_extension", { courseId: "10", assignmentId: "21", userId: "1", dueDate: "2026-10-05T23:59", confirm: true });
    expect(res.json.code).toBe("NOT_AUTHORIZED");
    expect(site.writes()).toHaveLength(0);
  });

  it("get_extensions lists existing overrides", async () => {
    const { call } = await connectFake(base());
    const res = await call("get_extensions", { courseId: "900", assignmentId: "21" });
    expect(res.json).toMatchObject({ count: 1, timezone: "America/New_York", extensions: [{ userId: "11", dueDate: "2026-10-05T03:59:00Z" }] });
  });
});

describe("update_assignment_dates", () => {
  const listing = staffAssignmentsPage([{ id: "21", title: "Staff HW", release: "2026-09-01T09:00", due: "2026-10-01T23:59", hard: "2026-10-03T23:59", timeLimit: 30 }]);
  const base = () => ({
    "GET /courses/900": listing,
    "GET /courses/900/assignments": listing,
    "GET /courses/900/assignments/21/edit": editAssignmentPage(),
    "POST /courses/900/assignments/21": location("/courses/900/assignments/21"),
  });

  it("previews current and new dates and writes nothing without confirm", async () => {
    const { call, site } = await connectFake(base());
    const res = await call("update_assignment_dates", { courseId: "900", assignmentId: "21", dueDate: "2026-10-02T23:59" });
    expect(res.json.changed).toBe(false);
    expect(res.json.preview.current.dueDate).toBe("2026-10-01T23:59");
    expect(res.json.preview.new).toEqual({ releaseDate: "2026-09-01T09:00", dueDate: "2026-10-02T23:59", lateDueDate: "2026-10-03T23:59" });
    expect(res.json.preview.timed).toMatch(/30 minute/);
    expect(site.writes()).toHaveLength(0);
  });

  it("with confirm it patches the edit form, keeping dates that were left out", async () => {
    const { call, site } = await connectFake(base());
    const res = await call("update_assignment_dates", { courseId: "900", assignmentId: "21", dueDate: "2026-10-02T23:59", confirm: true });
    expect(res.json.changed).toBe(true);
    const [w] = site.writes();
    const form = w.body as FormData;
    expect(form.get("_method")).toBe("patch");
    expect(form.get("authenticity_token")).toBe("EDIT-TOKEN-1");
    expect(form.get("assignment[release_date_string]")).toBe("2026-09-01T09:00");
    expect(form.get("assignment[due_date_string]")).toBe("2026-10-02T23:59");
    expect(form.get("assignment[hard_due_date_string]")).toBe("2026-10-03T23:59");
    expect(form.get("assignment[allow_late_submissions]")).toBe("1");
  });

  it("'none' removes the late deadline, an offset date is converted to the course timezone", async () => {
    const { call, site } = await connectFake(base());
    await call("update_assignment_dates", { courseId: "900", assignmentId: "21", lateDueDate: "none", dueDate: "2026-10-02T03:59:00Z", confirm: true });
    const form = site.writes()[0].body as FormData;
    expect(form.get("assignment[due_date_string]")).toBe("2026-10-01T23:59");
    expect(form.get("assignment[hard_due_date_string]")).toBe("");
    expect(form.get("assignment[allow_late_submissions]")).toBe("0");
  });

  it("rejects bad order, unknown assignments and student courses with no write", async () => {
    const { call, site } = await connectFake({ ...base(), "GET /courses/10": studentPage });
    const bad = (args: Record<string, unknown>) => call("update_assignment_dates", { courseId: "900", assignmentId: "21", confirm: true, ...args });
    expect((await bad({ dueDate: "2026-12-01T00:00" })).json.message).toMatch(/order/);
    expect((await bad({ assignmentId: "99", dueDate: "2026-10-02T23:59" })).json.code).toBe("NOT_FOUND");
    expect((await bad({})).json.code).toBe("VALIDATION_ERROR");
    expect((await call("update_assignment_dates", { courseId: "10", assignmentId: "100", dueDate: "2026-10-02T23:59", confirm: true })).json.code).toBe("NOT_AUTHORIZED");
    expect(site.writes()).toHaveLength(0);
  });
});
