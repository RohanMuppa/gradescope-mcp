/**
 * Staff-only reads: get_course_members and get_graders. A student calling them gets NOT_AUTHORIZED.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assertId, getText, type GsContext } from "../../gradescope/api.js";
import { parseGraders, parseRoster } from "../../gradescope/parse-staff.js";
import { guard, READ_ONLY, toolResponse } from "../tool-helpers.js";

export function registerMemberTools(server: McpServer, ctx: GsContext): void {
  server.registerTool(
    "get_course_members",
    {
      title: "Course roster (staff)",
      description:
        "List everyone in a course you teach or TA: name, email, role (Student, Instructor, TA, Reader), student id, user id and submission count. " +
        "Staff only: a student account gets NOT_AUTHORIZED, which is not a sign-in problem. The roster holds personal data, so show only what the user asked for. Read only.",
      inputSchema: z.object({ courseId: z.string().regex(/^\d+$/).describe("Course id from list_courses (a staff course).") }),
      annotations: READ_ONLY,
    },
    ({ courseId }) =>
      guard(async () => {
        assertId("courseId", courseId);
        const members = parseRoster(await getText(ctx, `/courses/${courseId}/memberships`, "the course roster"));
        return toolResponse({ courseId, count: members.length, members });
      })
  );

  server.registerTool(
    "get_graders",
    {
      title: "Graders of a question (staff, experimental)",
      description:
        "EXPERIMENTAL. Names of the graders who graded a question, read from the question's submissions page (courses/C/questions/Q/submissions). " +
        "Needs a questionId. The page layout could not be confirmed on the live site, so it reads every third table cell like the upstream library; check the result before relying on it. Staff only. Read only.",
      inputSchema: z.object({
        courseId: z.string().regex(/^\d+$/),
        questionId: z.string().regex(/^\d+$/).describe("Question id as it appears in Gradescope's question URLs."),
      }),
      annotations: READ_ONLY,
    },
    ({ courseId, questionId }) =>
      guard(async () => {
        assertId("courseId", courseId);
        assertId("questionId", questionId);
        const graders = parseGraders(await getText(ctx, `/courses/${courseId}/questions/${questionId}/submissions`, "the question's graders"));
        return toolResponse({ experimental: true, courseId, questionId, graders });
      })
  );
}
