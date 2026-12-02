import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { json, roleDenied } from "../helpers/fake-site.js";
import { connectFake } from "../helpers/harness.js";
import {
  accountPage,
  gradersPage,
  reviewGradesPage,
  rosterPage,
  staffAssignmentsPage,
  studentCoursePage,
  submissionJson,
} from "../helpers/pages.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const real = (name: string) => readFileSync(join(import.meta.dirname, "../fixtures/real", name), "utf8");

const account = accountPage({
  staff: [{ term: "Fall 2026", courses: [{ id: "900", short: "STAFF1", name: "Teaching" }] }],
  student: [{ term: "Fall 2026", courses: [{ id: "10", short: "CS1", name: "Intro" }] }],
  older: [{ term: "Spring 2025", courses: [{ id: "11", short: "CS0", name: "Old" }] }],
});

const studentRows = [
  { courseId: "10", assignmentId: "100", name: "HW1", submissionId: "1000", score: "8.0 / 10.0", due: "2026-09-08 23:59:00 -0400" },
  { courseId: "10", assignmentId: "101", name: "HW2", submissionId: "1010", statusText: "Submitted", due: "2026-09-15 23:59:00 -0400" },
  { courseId: "10", assignmentId: "102", name: "Quiz", submitButton: true, due: "2026-09-20 23:59:00 -0400" },
  { courseId: "10", assignmentId: "103", name: "HW3", statusText: "No Submission" },
];

const routes = () => ({
  "GET /account": account,
  "GET /courses/10": studentCoursePage(studentRows),
  "GET /courses/900": staffAssignmentsPage([{ id: "21", title: "Staff HW", timeLimit: 45 }]),
  "GET /courses/900/assignments": staffAssignmentsPage([{ id: "21", title: "Staff HW", timeLimit: 45 }]),
  "GET /courses/10/assignments": roleDenied,
  "GET /courses/10/memberships": roleDenied,
  "GET /courses/900/memberships": rosterPage([{ id: "1", name: "Ada Lovelace", email: "ada@example.test", role: "0", subs: 2 }]),
  "GET /courses/900/questions/7/submissions": gradersPage(["Grace H"]),
  "GET /courses/900/assignments/21/review_grades": reviewGradesPage([{ sid: "501", name: "Ada L", email: "ada@example.test", score: 9, graded: true }]),
  "GET /courses/10/assignments/100/submissions/1000.json": json(JSON.parse(submissionJson())),
  "GET /courses/900/assignments/21/submissions/501.json": json(JSON.parse(submissionJson({ current_user: { is_instructor: true } }))),
});

describe("tool list", () => {
  it("keeps gradescope_login first and marks reads read-only, writes destructive", async () => {
    const { client } = await connectFake(routes());
    const tools = (await client.listTools()).tools;
    expect(tools[0].name).toBe("gradescope_login");
    const names = tools.map((t) => t.name);
    for (const n of [
      "list_courses", "list_assignments", "get_grades", "get_course_members", "get_graders", "list_submissions",
      "get_assignment_submission", "upload_submission", "get_extensions", "update_extension", "update_assignment_dates",
    ]) {
      expect(names).toContain(n);
    }
    for (const n of ["list_courses", "list_assignments", "get_grades", "get_course_members", "get_graders", "list_submissions", "get_assignment_submission", "get_extensions"]) {
      expect(tools.find((t) => t.name === n)?.annotations).toMatchObject({ readOnlyHint: true });
    }
    for (const n of ["upload_submission", "update_extension", "update_assignment_dates"]) {
      const t = tools.find((x) => x.name === n)!;
      expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      expect(t.description).toMatch(/confirm/);
      expect(t.description).toMatch(/show the user/i);
    }
  });
});

describe("list_courses", () => {
  it("groups by term with role and active flags, and filters", async () => {
    const { call } = await connectFake(routes());
    const all = await call("list_courses");
    expect(all.json.count).toBe(3);
    expect(all.json.terms.map((t: any) => t.term)).toEqual(["Fall 2026", "Spring 2025"]);
    expect(all.json.terms[0].courses).toEqual(
      expect.arrayContaining([expect.objectContaining({ courseId: "900", role: "staff", active: true })])
    );
    const student = await call("list_courses", { role: "student", includeInactive: "false" });
    expect(student.json.count).toBe(1);
    expect((await call("list_courses", { term: "current" })).json.count).toBe(2);
    expect((await call("list_courses", { term: "Winter 1999" })).json).toMatchObject({ code: "NOT_FOUND" });
  });

  it("works on the real sanitized account page", async () => {
    const { call } = await connectFake({ "GET /account": real("account.html") });
    const res = await call("list_courses", { role: "staff" });
    expect(res.json.count).toBe(1);
    expect(JSON.stringify(res.json)).not.toMatch(/@/);
  });

  it("a second call is served from cache with one request", async () => {
    const { call, site } = await connectFake(routes());
    await call("list_courses");
    const second = await call("list_courses");
    expect(second.json._cache.cached).toBe(true);
    expect(site.gets("/account")).toHaveLength(1);
  });
});

describe("list_assignments", () => {
  it("student view: submission ids, scores, and a never-opened submit row", async () => {
    const { call, site } = await connectFake(routes());
    const res = await call("list_assignments", { courseId: "10" });
    expect(res.json.role).toBe("student");
    expect(res.json.count).toBe(4);
    expect(res.json.assignments[0]).toMatchObject({ assignmentId: "100", submissionId: "1000", score: 8, maxScore: 10 });
    expect(res.json.assignments[2]).toMatchObject({ name: "Quiz", canSubmit: true, submissionId: null });
    expect(site.calls.map((c) => c.path)).toEqual(["/courses/10"]);
  });

  it("student view on the real course page", async () => {
    const { call } = await connectFake({ "GET /courses/1000002": real("course.html") });
    const res = await call("list_assignments", { courseId: "1000002" });
    expect(res.json.role).toBe("student");
    expect(res.json.count).toBeGreaterThan(5);
  });

  it("staff view with timezone and time limit", async () => {
    const { call } = await connectFake(routes());
    const res = await call("list_assignments", { courseId: "900" });
    expect(res.json.role).toBe("staff");
    expect(res.json.assignments[0]).toMatchObject({ assignmentId: "21", timezone: "America/New_York", timeLimitMinutes: 45 });
  });

  it("falls back to /assignments when the course page has no table", async () => {
    const { call } = await connectFake({
      "GET /courses/900": "<html><body>staff home</body></html>",
      "GET /courses/900/assignments": staffAssignmentsPage([{ id: "21", title: "Staff HW" }]),
    });
    expect((await call("list_assignments", { courseId: "900" })).json.role).toBe("staff");
  });

  it("rejects a non-numeric course id before any request", async () => {
    const { call, site } = await connectFake(routes());
    const res = await call("list_assignments", { courseId: "../x" });
    expect(res.isError).toBe(true);
    expect(site.calls).toHaveLength(0);
  });
});

describe("get_grades", () => {
  it("shows not released and no submission instead of 0, and totals only graded work", async () => {
    const { call } = await connectFake(routes());
    const res = await call("get_grades", { term: "Fall 2026" });
    const course = res.json.courses[0];
    expect(course.assignments.map((a: any) => a.grade)).toEqual(["8 / 10", "not released", "unknown", "no submission"]);
    expect(course).toMatchObject({ gradedAssignments: 1, pointsEarnedOnGraded: 8, pointsPossibleOnGraded: 10, percentOfGradedPoints: 80 });
    expect(res.json.courses).toHaveLength(1);
  });

  it("an error in one course is reported and the rest continue", async () => {
    const { call } = await connectFake({
      "GET /account": accountPage({ student: [{ term: "Fall 2026", courses: [{ id: "10", short: "A", name: "a" }, { id: "12", short: "B", name: "b" }] }] }),
      "GET /courses/10": studentCoursePage(studentRows),
    });
    const res = await call("get_grades", { allCourses: true });
    expect(res.json.courses[0].course).toBe("A a");
    expect(res.json.courses[1]).toMatchObject({ courseId: "12", error: expect.stringContaining("not found") });
  });
});

describe("staff reads and role errors", () => {
  it("roster, graders and review list for a staff course", async () => {
    const { call } = await connectFake(routes());
    expect((await call("get_course_members", { courseId: "900" })).json.members[0]).toMatchObject({ fullName: "Ada Lovelace", role: "Student", submissions: 2 });
    const graders = await call("get_graders", { courseId: "900", questionId: "7" });
    expect(graders.json).toMatchObject({ experimental: true, graders: ["Grace H"] });
    const list = await call("list_submissions", { courseId: "900", assignmentId: "21" });
    expect(list.json).toMatchObject({ role: "staff", count: 1 });
    expect(list.json.submissions[0]).toMatchObject({ submissionId: "501", score: 9, graded: true });
  });

  it("a student on a staff route gets NOT_AUTHORIZED with no re-login", async () => {
    const { call, site } = await connectFake(routes());
    const res = await call("get_course_members", { courseId: "10" });
    expect(res.isError).toBe(true);
    expect(res.json.code).toBe("NOT_AUTHORIZED");
    expect(res.json.code).not.toBe("AUTH_REQUIRED");
    expect(site.calls.filter((c) => c.path.startsWith("/login"))).toHaveLength(0);
    expect(site.calls).toHaveLength(1);
  });

  it("a signed-out user gets AUTH_REQUIRED", async () => {
    const { call } = await connectFake(routes(), { signedIn: false });
    expect((await call("list_courses")).json.code).toBe("AUTH_REQUIRED");
  });
});

describe("get_assignment_submission and list_submissions (student)", () => {
  it("lists own submission and describes it without signed URLs", async () => {
    const { call } = await connectFake(routes());
    const list = await call("list_submissions", { courseId: "10", assignmentId: "100" });
    expect(list.json.submissions).toHaveLength(1);
    const res = await call("get_assignment_submission", { courseId: "10", assignmentId: "100" });
    expect(res.json).toMatchObject({ role: "student", score: 8.5, gradedCopyAvailable: true, files: [{ name: "scan.pdf", kind: "uploaded PDF", pages: 2 }] });
    expect(res.text).not.toContain("bucket.s3.amazonaws.com");
    expect(res.json.questions[1].rubric[0]).toMatchObject({ description: "Missing step", applied: true });
  });

  it("never opens an unsubmitted row or an assignment that is not in the list", async () => {
    const { call, site } = await connectFake(routes());
    const quiz = await call("get_assignment_submission", { courseId: "10", assignmentId: "102" });
    expect(quiz.json.code).toBe("NOT_FOUND");
    expect(quiz.json.message).toMatch(/timed/);
    const none = await call("list_submissions", { courseId: "10", assignmentId: "999" });
    expect(none.json.code).toBe("NOT_FOUND");
    expect(site.calls.map((c) => c.path)).toEqual(["/courses/10"]);
  });

  it("unreleased grades read 'not released'", async () => {
    const { call } = await connectFake({ ...routes(), "GET /courses/10/assignments/100/submissions/1000.json": json(JSON.parse(submissionJson({ grades_visible: false }))) });
    const res = await call("get_assignment_submission", { courseId: "10", assignmentId: "100" });
    expect(res.json.score).toBe("not released");
    expect(res.json.gradedCopyAvailable).toBe(false);
  });

  it("staff can find a submission by email", async () => {
    const { call } = await connectFake(routes());
    const res = await call("get_assignment_submission", { courseId: "900", assignmentId: "21", studentEmail: "ADA@example.test" });
    expect(res.json).toMatchObject({ role: "staff", submissionId: "501" });
    expect((await call("get_assignment_submission", { courseId: "900", assignmentId: "21" })).json.code).toBe("VALIDATION_ERROR");
    expect((await call("get_assignment_submission", { courseId: "900", assignmentId: "21", studentEmail: "nobody@x.test" })).json.code).toBe("NOT_FOUND");
  });
});
