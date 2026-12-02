import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCourses, resolveTerm, termsInOrder } from "../../src/gradescope/parse-courses.js";
import {
  parseStaffAssignments,
  parseStudentAssignments,
  toIsoWithOffset,
} from "../../src/gradescope/parse-assignments.js";
import { parseExtensions, parseGraders, parseRoster, parseStaffSubmissions } from "../../src/gradescope/parse-staff.js";
import { parseSubmissionJson } from "../../src/gradescope/parse-submission.js";
import {
  accountPage,
  extensionsPage,
  gradersPage,
  reviewGradesPage,
  rosterPage,
  staffAssignmentsPage,
  studentCoursePage,
  submissionJson,
} from "../helpers/pages.js";

const real = (name: string) => readFileSync(join(import.meta.dirname, "../fixtures/real", name), "utf8");

describe("parseCourses on the real sanitized /account page", () => {
  const courses = parseCourses(real("account.html"));

  it("splits instructor and student courses and marks the older block inactive", () => {
    const staff = courses.filter((c) => c.role === "staff");
    const students = courses.filter((c) => c.role === "student");
    expect(staff.map((c) => c.courseId)).toEqual(["1000001"]);
    expect(students.length).toBe(courses.length - 1);
    expect(courses.some((c) => !c.active)).toBe(true);
    expect(courses.find((c) => c.courseId === "1000007")).toMatchObject({ active: false, term: "Term 4", role: "student" });
    expect(courses.find((c) => c.courseId === "1000002")).toMatchObject({
      active: true,
      term: "Term 2",
      shortName: "COURSE2",
      name: "Course Name 2",
      assignmentCount: 36,
    });
  });

  it("skips the Create and Add buttons", () => {
    expect(courses.every((c) => /^\d+$/.test(c.courseId))).toBe(true);
    expect(new Set(courses.map((c) => c.courseId)).size).toBe(courses.length);
  });

  it("garbage HTML is a parse error, not an empty list", () => {
    expect(() => parseCourses("<html>login page</html>")).toThrowError(/course list/);
  });
});

describe("parseCourses on synthetic pages", () => {
  it("a student-only account (no headings) is all student", () => {
    const html = `<div id="account-show"><div class="courseList"><h3 class="courseList--term">Fall 2026</h3><div class="courseList--coursesForTerm"><a class="courseBox " href="/courses/5"><h3 class="courseBox--shortname">X</h3><div class="courseBox--name">Y</div></a></div></div></div>`;
    expect(parseCourses(html)).toEqual([{ courseId: "5", shortName: "X", name: "Y", term: "Fall 2026", role: "student", active: true }]);
  });

  it("an empty account is an empty list", () => {
    expect(parseCourses(`<div id="account-show"></div>`)).toEqual([]);
  });

  it("resolves 'current' to the first term with an active course, and terms case-insensitively", () => {
    const courses = parseCourses(
      accountPage({
        student: [{ term: "Fall 2026", courses: [{ id: "1", short: "A", name: "a" }] }],
        older: [{ term: "Spring 2025", courses: [{ id: "2", short: "B", name: "b" }] }],
      })
    );
    expect(termsInOrder(courses)).toEqual(["Fall 2026", "Spring 2025"]);
    expect(resolveTerm(courses, "current")).toBe("Fall 2026");
    expect(resolveTerm(courses, "spring 2025")).toBe("Spring 2025");
    expect(resolveTerm(courses, "winter 1999")).toBeUndefined();
  });
});

describe("parseStudentAssignments", () => {
  it("reads the real course fixture: ids, submission ids, scores and dates", () => {
    const rows = parseStudentAssignments(real("course.html"));
    expect(rows.length).toBeGreaterThan(5);
    const first = rows[0];
    expect(first).toMatchObject({
      assignmentId: "1000024",
      submissionId: "1000025",
      name: "Assignment 1",
      status: "graded",
      score: 5,
      maxScore: 10,
      dueDate: "2026-10-01T23:59:00-04:00",
    });
    expect(rows.some((r) => r.submissionId === null)).toBe(true);
  });

  it("handles link, text-only, submit-button, late-due and submitted rows, scoped to the table id", () => {
    const rows = parseStudentAssignments(
      studentCoursePage([
        { courseId: "1", assignmentId: "10", name: "HW1", submissionId: "100", score: "7.5 / 10.0", release: "2026-09-01 09:00:00 -0400", due: "2026-09-08 23:59:00 -0400" },
        { courseId: "1", assignmentId: "11", name: "HW2", statusText: "No Submission" },
        { courseId: "1", assignmentId: "12", name: "HW3", submitButton: true, due: "2026-12-01 23:59:00 -0500", lateDue: "2026-12-03 23:59:00 -0500" },
        { courseId: "1", assignmentId: "13", name: "HW4", submissionId: "130", statusText: "Submitted" },
        { courseId: "1", assignmentId: "14", name: "HW5", submissionId: "140", statusText: "1 Hour, 36 Minutes Late" },
      ])
    );
    expect(rows.map((r) => r.name)).toEqual(["HW1", "HW2", "HW3", "HW4", "HW5"]);
    expect(rows[0]).toMatchObject({ status: "graded", score: 7.5, maxScore: 10, releaseDate: "2026-09-01T09:00:00-04:00" });
    expect(rows[1]).toMatchObject({ status: "no_submission", assignmentId: null, submissionId: null, canSubmit: false });
    expect(rows[2]).toMatchObject({ assignmentId: "12", submissionId: null, canSubmit: true, lateDueDate: "2026-12-03T23:59:00-05:00" });
    expect(rows[3].status).toBe("submitted");
    expect(rows[3].score).toBeUndefined();
    expect(rows[4]).toMatchObject({ late: true });
  });

  it("an empty table is an empty list, a missing table is a parse error", () => {
    expect(parseStudentAssignments(studentCoursePage([]))).toEqual([]);
    expect(() => parseStudentAssignments("<html>nope</html>")).toThrowError(/assignment list/);
  });

  it("toIsoWithOffset keeps unknown formats readable", () => {
    expect(toIsoWithOffset("2026-10-01 23:59:00 -0400")).toBe("2026-10-01T23:59:00-04:00");
    expect(toIsoWithOffset("soon")).toBe("soon");
    expect(toIsoWithOffset(undefined)).toBeUndefined();
  });
});

describe("parseStaffAssignments", () => {
  it("reads table_data, skips sections, and applies the separate timezone key", () => {
    const rows = parseStaffAssignments(
      staffAssignmentsPage([
        { id: "21", title: "Quiz", hard: "2026-10-03T23:59", timeLimit: 30, points: "20.0" },
        { id: "22", title: "HW", published: false },
      ])
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      assignmentId: "21",
      name: "Quiz",
      timezone: "America/New_York",
      releaseDate: "2026-09-01T09:00",
      dueDate: "2026-10-01T23:59",
      lateDueDate: "2026-10-03T23:59",
      totalPoints: 20,
      timeLimitMinutes: 30,
    });
    expect(rows[1]).toMatchObject({ isPublished: false, timeLimitMinutes: undefined });
  });

  it("a page without the props is a parse error", () => {
    expect(() => parseStaffAssignments("<html></html>")).toThrowError(/assignment list/);
  });
});

describe("staff pages", () => {
  it("roster: roles, ids, names, submission counts by header, missing user id", () => {
    const members = parseRoster(
      rosterPage([
        { id: "11", name: "Ada Lovelace", email: "ada@example.test", role: "0", subs: 3, sid: "A1" },
        { id: "12", name: "Grace Hopper", email: "grace@example.test", role: "2", subs: 0, noUserId: true },
        { id: "13", name: "Alan Turing", email: "alan@example.test", role: "1" },
      ])
    );
    expect(members).toHaveLength(3);
    expect(members[0]).toMatchObject({ userId: "11", fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", role: "Student", studentId: "A1", submissions: 3 });
    expect(members[1].role).toBe("TA");
    expect(members[1].userId).toBeUndefined();
    expect(members[2].role).toBe("Instructor");
  });

  it("roster: no table is a parse error", () => {
    expect(() => parseRoster("<html></html>")).toThrowError(/roster/);
  });

  it("review_grades: ids, email, score, graded and viewed flags", () => {
    const rows = parseStaffSubmissions(
      reviewGradesPage([
        { sid: "501", name: "Ada L", email: "ada@example.test", score: 9, graded: true, viewed: false },
        { sid: "502", name: "Grace H", email: "grace@example.test" },
      ])
    );
    expect(rows).toEqual([
      { submissionId: "501", name: "Ada L", email: "ada@example.test", score: 9, graded: true, viewed: false, submittedAt: "2026-09-01 13:47:03 -0400" },
      { submissionId: "502", name: "Grace H", email: "grace@example.test", graded: false, viewed: false, submittedAt: "2026-09-01 13:47:03 -0400" },
    ]);
  });

  it("extensions: existing overrides, student list and the page's token", () => {
    const page = parseExtensions(
      extensionsPage(
        [{ userId: "11", name: "Ada L", due: "2026-10-05T03:59:00Z", hard: "2026-10-07T03:59:00Z" }],
        [{ id: 11, email: "ada@example.test", name: "Ada L" }, { id: 12, email: "grace@example.test", name: "Grace H" }]
      )
    );
    expect(page.extensions).toEqual([
      { userId: "11", name: "Ada L", releaseDate: undefined, dueDate: "2026-10-05T03:59:00Z", lateDueDate: "2026-10-07T03:59:00Z", timezone: "America/New_York" },
    ]);
    expect(page.students.map((s) => s.userId)).toEqual(["11", "12"]);
    expect(page.timezone).toBe("America/New_York");
    expect(page.assignmentDates?.dueDate).toBe("2026-10-01T23:59");
    expect(page.csrfToken).toBe("CSRF-TOKEN-1");
  });

  it("extensions: an empty table still parses", () => {
    expect(parseExtensions(extensionsPage([], [])).extensions).toEqual([]);
    expect(() => parseExtensions("<html></html>")).toThrowError(/extensions/);
  });

  it("graders: every third cell, deduplicated, blanks dropped", () => {
    expect(parseGraders(gradersPage(["Grace H", "Grace H", "", "Alan T"]))).toEqual(["Grace H", "Alan T"]);
  });
});

describe("parseSubmissionJson", () => {
  it("reads scores, rubric, comments, original PDF and the graded copy path", () => {
    const d = parseSubmissionJson(submissionJson(), "77");
    expect(d).toMatchObject({ submissionId: "77", score: 8.5, maxScore: 10, gradesVisible: true, exportAllowed: true, gradedPdfPath: "/courses/1/assignments/5/submissions/77.pdf" });
    expect(d.originalPdf).toEqual({ url: "https://bucket.s3.amazonaws.com/orig.pdf?sig=S", filename: "scan.pdf", pages: 2 });
    expect(d.questions[0]).toMatchObject({ title: "1: Q one", score: 4, maxScore: 4, comments: ["Nice"] });
    expect(d.questions[1].rubric).toEqual([
      { description: "Missing step", points: -1.5, applied: true },
      { description: "Perfect", points: 0, applied: false },
    ]);
  });

  it("unreleased grades are never reported as 0", () => {
    const d = parseSubmissionJson(submissionJson({ grades_visible: false }), "77");
    expect(d.gradesVisible).toBe(false);
    expect(d.score).toBeUndefined();
    expect(d.questions.every((q) => q.score === undefined && q.rubric.length === 0)).toBe(true);
  });

  it("programming submissions list text files and the autograder result", () => {
    const d = parseSubmissionJson(
      submissionJson({
        pdf_attachment: undefined,
        text_files: [{ file: { url: "https://bucket.s3.amazonaws.com/main.py?sig=1", filename: "main.py" } }, { file: { url: "https://bucket.s3.amazonaws.com/u.py?sig=2" }, filename: "u.py" }],
        autograder_results: { tests: [{ name: "t1", status: "passed", score: "1", max_score: "1" }, { name: "secret", visibility: "hidden" }], output: "ok" },
      }),
      "77"
    );
    expect(d.originalPdf).toBeUndefined();
    expect(d.textFiles.map((f) => f.name)).toEqual(["main.py", "u.py"]);
    expect(d.autograder?.tests[1]).toMatchObject({ name: "secret", hidden: true });
  });

  it("HTML instead of JSON is a parse error that says so", () => {
    expect(() => parseSubmissionJson("<html>log in</html>", "1")).toThrowError(/something other than submission data/);
  });
});
