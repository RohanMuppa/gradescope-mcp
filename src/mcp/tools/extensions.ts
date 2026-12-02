/**
 * Staff extensions: get_extensions (read) and update_extension (write).
 * Ported from nyuoss/gradescope-api (MIT, see NOTICE): POST JSON {override:{user_id, settings}} with UTC dates.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assertId, getText, gsRequest, type GsContext } from "../../gradescope/api.js";
import { parseExtensions } from "../../gradescope/parse-staff.js";
import { GradescopeError } from "../../utils/errors.js";
import { formatLocal, formatUtc, parseInstant } from "../../utils/dates.js";
import { confirmField, guard, READ_ONLY, toolResponse, WRITES } from "../tool-helpers.js";

const DATE_HELP =
  "Local time in the course's timezone as YYYY-MM-DDTHH:MM, or with a Z or +HH:MM offset for an exact instant.";

export function registerExtensionTools(server: McpServer, ctx: GsContext): void {
  server.registerTool(
    "get_extensions",
    {
      title: "Get extensions for an assignment (staff)",
      description:
        "List the extensions already granted on an assignment (student, release/due/late-due overrides, UTC) plus the assignment's own dates and timezone. Staff only. Read only.",
      inputSchema: z.object({ courseId: z.string().regex(/^\d+$/), assignmentId: z.string().regex(/^\d+$/) }),
      annotations: READ_ONLY,
    },
    ({ courseId, assignmentId }) =>
      guard(async () => {
        assertId("courseId", courseId);
        assertId("assignmentId", assignmentId);
        const page = parseExtensions(await getText(ctx, `/courses/${courseId}/assignments/${assignmentId}/extensions`, "the extensions page"));
        return toolResponse({
          courseId,
          assignmentId,
          timezone: page.timezone,
          assignmentDates: page.assignmentDates,
          count: page.extensions.length,
          extensions: page.extensions.map(({ timezone: _tz, ...e }) => e),
        });
      })
  );

  server.registerTool(
    "update_extension",
    {
      title: "Grant or change a student extension (staff)",
      description:
        "WRITE: set an extension for one student on an assignment. It replaces that student's current extension and is visible to the student at once. " +
        "Before setting confirm to true, show the user the student, the old and new dates (the preview gives both) and get a clear yes. With confirm false (the default) nothing is changed and you get that preview. " +
        "Identify the student by userId or studentEmail. Give at least one of releaseDate, dueDate, lateDueDate. Order must be release <= due <= late due. " +
        DATE_HELP,
      inputSchema: z.object({
        courseId: z.string().regex(/^\d+$/),
        assignmentId: z.string().regex(/^\d+$/),
        userId: z.string().regex(/^\d+$/).optional(),
        studentEmail: z.string().optional(),
        releaseDate: z.string().optional().describe(DATE_HELP),
        dueDate: z.string().optional().describe(DATE_HELP),
        lateDueDate: z.string().optional().describe(DATE_HELP),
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
        const page = parseExtensions(await getText(ctx, `/courses/${courseId}/assignments/${assignmentId}/extensions`, "the extensions page"));
        const zone = page.timezone ?? "UTC";

        let student = page.students.find((s) => (args.userId ? s.userId === args.userId : s.email?.toLowerCase() === args.studentEmail?.toLowerCase()));
        if (!args.userId && !args.studentEmail) throw new GradescopeError("VALIDATION_ERROR", "Give userId or studentEmail.");
        if (!student && args.userId) student = { userId: args.userId };
        if (!student) throw new GradescopeError("NOT_FOUND", "No student with that email in this course.");

        const wanted: Record<string, number> = {};
        for (const [key, text] of [["release_date", args.releaseDate], ["due_date", args.dueDate], ["hard_due_date", args.lateDueDate]] as const) {
          if (!text) continue;
          const ms = parseInstant(text, zone);
          if (ms === null) throw new GradescopeError("VALIDATION_ERROR", `Not a date: "${text}". ${DATE_HELP}`);
          wanted[key] = ms;
        }
        const ordered = [wanted.release_date, wanted.due_date, wanted.hard_due_date].filter((n) => n !== undefined);
        if (ordered.some((n, i) => i > 0 && n < ordered[i - 1])) {
          throw new GradescopeError("VALIDATION_ERROR", "Dates must be in order: release <= due <= late due.");
        }

        const current = page.extensions.find((e) => e.userId === student!.userId);
        const show = (iso?: string) => (iso ? { utc: iso, local: formatLocal(Date.parse(iso), zone) } : null);
        const preview = {
          student: student.name ?? current?.name ?? student.userId,
          userId: student.userId,
          timezone: zone,
          assignmentDates: page.assignmentDates,
          currentExtension: current ? { release: show(current.releaseDate), due: show(current.dueDate), lateDue: show(current.lateDueDate) } : null,
          newExtension: Object.fromEntries(Object.entries(wanted).map(([k, ms]) => [k, { utc: formatUtc(ms), local: formatLocal(ms, zone) }])),
        };
        if (!args.confirm) {
          return toolResponse({ changed: false, message: "Preview only. No extension was changed. Ask the user, then call again with confirm true.", preview });
        }

        const settings: Record<string, unknown> = { visible: true };
        for (const [k, ms] of Object.entries(wanted)) settings[k] = { type: "absolute", value: formatUtc(ms) };
        const res = await gsRequest(
          ctx,
          `/courses/${courseId}/assignments/${assignmentId}/extensions`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json", ...(page.csrfToken && { "X-CSRF-Token": page.csrfToken }) },
            body: JSON.stringify({ override: { user_id: student.userId, settings } }),
          },
          "the extension"
        );
        if (res.status !== 200) {
          throw new GradescopeError("UNKNOWN_ERROR", `Gradescope did not accept the extension (HTTP ${res.status}). Nothing was changed as far as the response shows.`);
        }
        return toolResponse({ changed: true, message: "Extension saved.", preview });
      })
  );
}
