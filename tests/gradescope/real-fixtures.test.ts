import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, "../fixtures/real", name), "utf8");

describe("sanitized fixtures recorded from gradescope.com (2026-12-02)", () => {
  const account = fixture("account.html");
  const course = fixture("course.html");

  it("/account has Student and Instructor headings, in that order after the dashboard heading", () => {
    const headings = [...account.matchAll(/<h\d class="pageHeading">([^<]*)</g)].map((m) => m[1]);
    expect(headings).toEqual(["Course Dashboard", "Instructor Courses", "Student Courses"]);
  });

  it("/account course boxes link to /courses/<id> and carry shortname, name and assignment count", () => {
    const boxes = [...account.matchAll(/<a class="courseBox " [^>]*href="\/courses\/(\d+)"/g)];
    expect(boxes.length).toBeGreaterThan(1);
    expect(new Set(boxes.map((m) => m[1])).size).toBe(boxes.length);
    for (const cls of ["courseBox--shortname", "courseBox--name", "courseBox--assignments", "courseList--term"]) {
      expect(account).toContain(`class="${cls}"`);
    }
  });

  it("/account holds no session secrets", () => {
    expect(account).not.toMatch(/signed_token|_gradescope_session|remember_me/);
    expect(account).toContain("FAKE-CSRF-TOKEN");
  });

  it("a course page has the student assignments table with name, status and due columns", () => {
    expect(course).toContain('<table class="table" id="assignments-student-table">');
    const headers = [...course.matchAll(/<th role="columnheader" scope="col">([^<]*)</g)].map((m) => m[1]);
    expect(headers).toEqual(["Name", "Status"]);
    expect(course).toMatch(/<th class="table--primaryLink" role="rowheader" scope="row"><a [^>]*href="\/courses\/\d+\/assignments\/\d+\/submissions\/\d+"/);
    expect(course).toContain('class="submissionStatus--score"');
    expect(course).toContain('class="submissionTimeChart--dueDate"');
  });

  it("a course page shows the instructors sidebar and the course id", () => {
    expect(course).toMatch(/id="sidebar-instructor-\d+"/);
    expect(course).toMatch(/class="courseHeader--courseID">Course ID: \d+</);
  });
});
