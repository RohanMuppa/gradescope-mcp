/**
 * Parses the assignment lists on /courses/:id.
 *
 * Student view: `#assignments-student-table` rows. Ported from the idea in nyuoss/gradescope-api
 * (MIT, see NOTICE) with its fragile `[1:-1]` row slice replaced by the table id, and with the
 * submission id kept (the link is /courses/C/assignments/A/submissions/S).
 * Staff view: the AssignmentsTable React props JSON, whose dates carry no zone (it sits in a
 * separate `timezone` key).
 */

import * as cheerio from "cheerio";
import { ParseError } from "../utils/errors.js";
import { reactProps } from "./html.js";
import { listedHandout, type StaffAssignment, type StudentAssignment, type StudentStatus } from "./types.js";

/** "2026-10-01 23:59:00 -0400" to "2026-10-01T23:59:00-04:00". Unrecognised input is returned as is. */
export function toIsoWithOffset(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-])(\d{2}):?(\d{2})$/.exec(raw.trim());
  return m ? `${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}` : raw.trim();
}

function parseScore(text: string): { score?: number; maxScore?: number } {
  const m = /(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(text);
  return m ? { score: Number(m[1]), maxScore: Number(m[2]) } : {};
}

export function hasStudentTable(html: string): boolean {
  return html.includes('id="assignments-student-table"');
}

export function parseStudentAssignments(html: string): StudentAssignment[] {
  const $ = cheerio.load(html);
  const table = $("table#assignments-student-table");
  if (table.length === 0) {
    throw new ParseError("Could not read the assignment list", "table#assignments-student-table", "no such element");
  }
  const rows: StudentAssignment[] = [];
  table.find("tbody tr").each((_, tr) => {
    const row = $(tr);
    const head = row.find("th").first();
    const link = head.find("a[href]").first();
    const submit = head.find("button.js-submitAssignment").first();
    const href = link.attr("href") ?? "";
    const ids = /\/assignments\/(\d+)(?:\/submissions\/(\d+))?/.exec(href);
    const assignmentId = ids?.[1] ?? submit.attr("data-assignment-id");

    const statusCell = row.find("td.submissionStatus").first();
    const scoreText = statusCell.find(".submissionStatus--score").text().trim();
    const statusText = statusCell.find(".submissionStatus--text").text().trim();
    const score = parseScore(scoreText);
    let status: StudentStatus = "unknown";
    if (score.score !== undefined) status = "graded";
    else if (/no submission/i.test(statusText)) status = "no_submission";
    else if (ids?.[2] || /submitted/i.test(statusText)) status = "submitted";

    const dues = row.find("time.submissionTimeChart--dueDate");
    rows.push({
      assignmentId: assignmentId ?? null,
      name: head.text().replace(/\s+/g, " ").trim(),
      submissionId: ids?.[2] ?? null,
      status,
      statusText: statusText || scoreText,
      ...score,
      releaseDate: toIsoWithOffset(row.find("time.submissionTimeChart--releaseDate").attr("datetime")),
      dueDate: toIsoWithOffset(dues.eq(0).attr("datetime")),
      lateDueDate: toIsoWithOffset(dues.eq(1).attr("datetime")),
      canSubmit: submit.length > 0,
      [listedHandout]: submit.attr("data-template-url")?.trim() || undefined,
      late: /\blate\b/i.test(statusText),
    });
  });
  return rows;
}

function zoneName(tz: unknown): string | undefined {
  if (typeof tz === "string") return tz;
  if (tz && typeof tz === "object") {
    const t = tz as Record<string, unknown>;
    for (const k of ["identifier", "zone", "name", "abbr"]) if (typeof t[k] === "string") return t[k] as string;
  }
  return undefined;
}

function num(v: unknown): number | undefined {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export function hasStaffTable(html: string): boolean {
  return html.includes('data-react-class="AssignmentsTable"');
}

export function parseStaffAssignments(html: string): StaffAssignment[] {
  const props = reactProps(html, "AssignmentsTable");
  if (!props || !Array.isArray(props.table_data)) {
    throw new ParseError("Could not read the assignment list", "AssignmentsTable props with table_data", "missing");
  }
  const timezone = zoneName(props.timezone);
  const out: StaffAssignment[] = [];
  for (const raw of props.table_data as Array<Record<string, unknown>>) {
    if (raw.type !== "assignment") continue;
    const url = str(raw.url) ?? "";
    const id = /\/assignments\/(\d+)/.exec(url)?.[1] ?? /(\d+)$/.exec(str(raw.id) ?? "")?.[1];
    if (!id) continue;
    const window = (raw.submission_window ?? {}) as Record<string, unknown>;
    out.push({
      assignmentId: id,
      name: str(raw.title) ?? "",
      releaseDate: str(window.release_date),
      dueDate: str(window.due_date),
      lateDueDate: str(window.hard_due_date),
      timezone,
      totalPoints: num(raw.total_points),
      isPublished: typeof raw.is_published === "boolean" ? raw.is_published : undefined,
      timeLimitMinutes: num(window.time_limit),
      activeSubmissions: num(raw.num_active_submissions),
      gradingProgress: num(raw.grading_progress),
    });
  }
  return out;
}
