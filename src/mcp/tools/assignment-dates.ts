/**
 * update_assignment_dates (staff write). Ported from nyuoss/gradescope-api (MIT, see NOTICE): PATCH the
 * assignment through its edit form. Unlike upstream, dates you leave out keep their current value
 * instead of being cleared.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assertId, getText, gsRequest, listCourseAssignments, type GsContext } from "../../gradescope/api.js";
import { csrfToken } from "../../gradescope/html.js";
import type { StaffAssignment } from "../../gradescope/types.js";
import { formatLocal, parseInstant } from "../../utils/dates.js";
import { GradescopeError } from "../../utils/errors.js";
import { confirmField, guard, toolResponse, WRITES } from "../tool-helpers.js";

const DATE_HELP =
  "Local time in the course's timezone as YYYY-MM-DDTHH:MM, or with a Z or +HH:MM offset. Leave out to keep the current value.";

export function registerAssignmentDateTools(server: McpServer, ctx: GsContext): void {
  server.registerTool(
    "update_assignment_dates",
    {
      title: "Change assignment dates (staff)",
      description:
        "WRITE: change the release, due or late-due date of an assignment for the whole class. Students see it immediately. " +
        "Before setting confirm to true, show the user the assignment with its current and new dates (the preview gives both) and get a clear yes. With confirm false (the default) nothing is changed. " +
        "Dates you leave out keep their current value. Set lateDueDate to \"none\" to turn late submissions off. Staff only.",
      inputSchema: z.object({
        courseId: z.string().regex(/^\d+$/),
        assignmentId: z.string().regex(/^\d+$/),
        releaseDate: z.string().optional().describe(DATE_HELP),
        dueDate: z.string().optional().describe(DATE_HELP),
        lateDueDate: z.string().optional().describe(`${DATE_HELP} "none" removes the late deadline.`),
        confirm: confirmField(),
      }),
      annotations: WRITES,
    },
    (args) =>
      guard(async () => {
        const { courseId, assignmentId } = args;
        assertId("courseId", courseId);
        assertId("assignmentId", assignmentId);
        if (!args.releaseDate && !args.dueDate && !args.lateDueDate) {
          throw new GradescopeError("VALIDATION_ERROR", "Give at least one of releaseDate, dueDate, lateDueDate.");
        }
        ctx.cache.delete(`assignments:${courseId}`);
        const listing = await listCourseAssignments(ctx, courseId);
        if (listing.role !== "staff") throw new GradescopeError("NOT_AUTHORIZED", "Only instructors and TAs can change assignment dates.");
        const current: StaffAssignment | undefined = listing.assignments.find((a) => a.assignmentId === assignmentId);
        if (!current) throw new GradescopeError("NOT_FOUND", `Assignment ${assignmentId} is not in this course.`);
        const zone = current.timezone ?? "UTC";

        const resolve = (text: string | undefined, now: string | undefined): string | undefined => {
          if (text === undefined) return now;
          if (text === "none") return undefined;
          const ms = parseInstant(text, zone);
          if (ms === null) throw new GradescopeError("VALIDATION_ERROR", `Not a date: "${text}". ${DATE_HELP}`);
          return formatLocal(ms, zone);
        };
        const next = {
          releaseDate: resolve(args.releaseDate, current.releaseDate),
          dueDate: resolve(args.dueDate, current.dueDate),
          lateDueDate: resolve(args.lateDueDate, current.lateDueDate),
        };
        const present = [next.releaseDate, next.dueDate, next.lateDueDate].filter((d): d is string => Boolean(d));
        if (present.some((d, i) => i > 0 && d < present[i - 1])) {
          throw new GradescopeError("VALIDATION_ERROR", "Dates must be in order: release <= due <= late due.");
        }
        const preview = {
          assignment: current.name,
          timezone: zone,
          timed: current.timeLimitMinutes ? `${current.timeLimitMinutes} minute time limit (unchanged)` : undefined,
          current: { releaseDate: current.releaseDate, dueDate: current.dueDate, lateDueDate: current.lateDueDate },
          new: next,
        };
        if (!args.confirm) {
          return toolResponse({ changed: false, message: "Preview only. No dates were changed. Ask the user, then call again with confirm true.", preview });
        }

        const editPath = `/courses/${courseId}/assignments/${assignmentId}/edit`;
        const token = csrfToken(await getText(ctx, editPath, "the assignment edit page"));
        if (!token) throw new GradescopeError("PARSE_FAILED", "Could not find Gradescope's security token on the edit page.");
        const form = new FormData();
        form.set("utf8", "✓");
        form.set("_method", "patch");
        form.set("authenticity_token", token);
        form.set("assignment[release_date_string]", next.releaseDate ?? "");
        form.set("assignment[due_date_string]", next.dueDate ?? "");
        form.set("assignment[allow_late_submissions]", next.lateDueDate ? "1" : "0");
        form.set("assignment[hard_due_date_string]", next.lateDueDate ?? "");
        form.set("commit", "Save");
        const res = await gsRequest(
          ctx,
          `/courses/${courseId}/assignments/${assignmentId}`,
          { method: "POST", body: form, headers: { Referer: `https://www.gradescope.com${editPath}` } },
          "the assignment"
        );
        if (res.status >= 400) {
          throw new GradescopeError("UNKNOWN_ERROR", `Gradescope did not accept the new dates (HTTP ${res.status}). Nothing was changed as far as the response shows.`);
        }
        ctx.cache.delete(`assignments:${courseId}`);
        return toolResponse({ changed: true, message: "Dates saved.", preview });
      })
  );
}
