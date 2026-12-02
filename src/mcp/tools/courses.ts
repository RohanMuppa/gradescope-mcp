/**
 * Read tools for courses, assignments and grades: list_courses, list_assignments, get_grades.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { listCourseAssignments, listCourses, type GsContext } from "../../gradescope/api.js";
import { resolveTerm, termsInOrder } from "../../gradescope/parse-courses.js";
import type { Course, StudentAssignment } from "../../gradescope/types.js";
import { GradescopeError } from "../../utils/errors.js";
import { guard, looseBoolean, READ_ONLY, toolResponse } from "../tool-helpers.js";

export function groupByTerm(courses: Course[]) {
  return termsInOrder(courses).map((term) => ({
    term,
    courses: courses
      .filter((c) => c.term === term)
      .map(({ term: _t, ...rest }) => rest),
  }));
}

/** How a student row reads in a grade summary. A missing score is never 0. */
export function gradeDisplay(a: StudentAssignment): string {
  if (a.score !== undefined && a.maxScore !== undefined) return `${a.score} / ${a.maxScore}`;
  if (a.status === "no_submission") return "no submission";
  if (a.status === "submitted") return "not released";
  return "unknown";
}

export function registerCourseTools(server: McpServer, ctx: GsContext): void {
  server.registerTool(
    "list_courses",
    {
      title: "List Gradescope courses",
      description:
        "List the user's Gradescope courses grouped by term, with role (student or staff, where staff means instructor, TA or reader) and whether the course is active or in the older-courses list. " +
        "Use this first to turn a course name into a courseId. Read only.",
      inputSchema: z.object({
        term: z.string().optional().describe('Only this term, e.g. "Fall 2026". "current" means the newest term that has an active course.'),
        role: z.enum(["all", "student", "staff"]).default("all").describe("Only courses where the user has this role. Default all."),
        includeInactive: looseBoolean().default(true).describe("Include older courses. Default true."),
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      guard(async () => {
        const { courses, cached } = await listCourses(ctx);
        let list = courses;
        if (args.term) {
          const term = resolveTerm(courses, args.term);
          if (!term) {
            throw new GradescopeError("NOT_FOUND", `No term called "${args.term}". Terms: ${termsInOrder(courses).join(", ") || "none"}.`);
          }
          list = list.filter((c) => c.term === term);
        }
        if (args.role !== "all") list = list.filter((c) => c.role === args.role);
        if (!args.includeInactive) list = list.filter((c) => c.active);
        return toolResponse({ count: list.length, terms: groupByTerm(list) }, { cached });
      })
  );

  server.registerTool(
    "list_assignments",
    {
      title: "List assignments in a course",
      description:
        "List the assignments of one course. Works for student and staff courses and says which it found. " +
        "Student view: name, assignmentId, submissionId, release/due/late-due dates, status, score. A row with canSubmit true is not submitted yet and is never opened by this server. " +
        "Staff view: name, dates (local time plus the course timezone), points, published, time limit. Read only.",
      inputSchema: z.object({ courseId: z.string().regex(/^\d+$/).describe("Course id from list_courses.") }),
      annotations: READ_ONLY,
    },
    ({ courseId }) =>
      guard(async () => {
        const { cached, ...result } = await listCourseAssignments(ctx, courseId);
        return toolResponse({ courseId, count: result.assignments.length, ...result }, { cached });
      })
  );

  server.registerTool(
    "get_grades",
    {
      title: "Grade summary across courses",
      description:
        "Scores for every assignment in the user's student courses. A score that is not released is shown as \"not released\" and a missed assignment as \"no submission\", never as 0. " +
        "Defaults to the current term. Use courseIds or term to choose, or allCourses for everything (one request per course, about one per second). Staff courses are skipped. Read only.",
      inputSchema: z.object({
        courseIds: z.array(z.string().regex(/^\d+$/)).max(40).optional().describe("Specific courses."),
        term: z.string().optional().describe('A term such as "Fall 2026", or "current" (the default).'),
        allCourses: looseBoolean().default(false).describe("Every student course across all terms. Can take minutes."),
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      guard(async () => {
        const { courses } = await listCourses(ctx);
        const students = courses.filter((c) => c.role === "student");
        let chosen: Course[];
        if (args.courseIds?.length) {
          chosen = students.filter((c) => args.courseIds!.includes(c.courseId));
        } else if (args.allCourses) {
          chosen = students;
        } else {
          const term = resolveTerm(courses, args.term ?? "current");
          if (!term) throw new GradescopeError("NOT_FOUND", `No term called "${args.term}".`);
          chosen = students.filter((c) => c.term === term);
        }
        const out = [];
        for (const course of chosen) {
          try {
            const res = await listCourseAssignments(ctx, course.courseId);
            if (res.role !== "student") continue;
            const graded = res.assignments.filter((a) => a.score !== undefined && a.maxScore !== undefined);
            const earned = graded.reduce((n, a) => n + (a.score ?? 0), 0);
            const possible = graded.reduce((n, a) => n + (a.maxScore ?? 0), 0);
            out.push({
              courseId: course.courseId,
              term: course.term,
              course: `${course.shortName} ${course.name}`.trim(),
              gradedAssignments: graded.length,
              pointsEarnedOnGraded: earned,
              pointsPossibleOnGraded: possible,
              percentOfGradedPoints: possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null,
              assignments: res.assignments.map((a) => ({
                name: a.name,
                assignmentId: a.assignmentId,
                grade: gradeDisplay(a),
                ...(a.dueDate && { dueDate: a.dueDate }),
                ...(a.late && { late: true }),
              })),
            });
          } catch (err) {
            if (!(err instanceof GradescopeError) || err.code === "AUTH_REQUIRED" || err.code === "AUTH_EXPIRED") throw err;
            out.push({ courseId: course.courseId, term: course.term, error: err.message });
          }
        }
        return toolResponse({
          note: "percentOfGradedPoints counts only assignments with a released score. It is not the course grade.",
          courses: out,
        });
      })
  );
}
