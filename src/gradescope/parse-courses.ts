/**
 * Parses the /account page into courses grouped by term, role and active state.
 *
 * Ported from the idea in nyuoss/gradescope-api (MIT, see NOTICE) and re-keyed on the markup
 * verified live on 2026-12-02: terms are `h3.courseList--term` followed by
 * `div.courseList--coursesForTerm`, roles are `h2.pageHeading` ("Instructor Courses" or
 * "Student Courses"), and older terms sit inside `div.courseList--inactiveCourses`.
 */

import * as cheerio from "cheerio";
import { ParseError } from "../utils/errors.js";
import type { Course, CourseRole } from "./types.js";

export function parseCourses(html: string): Course[] {
  const $ = cheerio.load(html);
  const root = $("#account-show");
  if (root.length === 0) {
    throw new ParseError("Could not read the Gradescope course list", "div#account-show", "no such element");
  }

  const courses: Course[] = [];
  let role: CourseRole = "student";
  let term = "No term";
  root.find("h2.pageHeading, h3.courseList--term, a.courseBox").each((_, el) => {
    const node = $(el);
    if (el.tagName === "h2") {
      role = /instructor|teaching|staff/i.test(node.text()) ? "staff" : "student";
      term = "No term";
    } else if (el.tagName === "h3") {
      term = node.text().trim() || "No term";
    } else {
      const href = node.attr("href") ?? "";
      const id = /^\/courses\/(\d+)\/?$/.exec(href)?.[1];
      if (!id) return;
      const count = /(\d+)\s+assignment/.exec(node.find(".courseBox--assignments").text())?.[1];
      courses.push({
        courseId: id,
        shortName: node.find(".courseBox--shortname").text().trim(),
        name: node.find(".courseBox--name").text().trim(),
        term,
        role,
        active: node.closest(".courseList--inactiveCourses").length === 0,
        ...(count !== undefined && { assignmentCount: Number(count) }),
      });
    }
  });
  return courses;
}

/** Terms in the order Gradescope lists them (newest first), without repeats. */
export function termsInOrder(courses: Course[]): string[] {
  return [...new Set(courses.map((c) => c.term))];
}

/** "current" is the first term that has an active course. */
export function resolveTerm(courses: Course[], term: string): string | undefined {
  if (term.toLowerCase() === "current") return courses.find((c) => c.active)?.term;
  const wanted = term.trim().toLowerCase();
  return termsInOrder(courses).find((t) => t.toLowerCase() === wanted);
}
