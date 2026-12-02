/**
 * Parsers for staff-only pages: roster, submission list, extensions, graders.
 *
 * Roster and extensions logic is ported from nyuoss/gradescope-api (MIT, see NOTICE). The roster
 * column for submission counts is found by header text instead of position (upstream issue #66).
 */

import * as cheerio from "cheerio";
import { ParseError } from "../utils/errors.js";
import { csrfToken, reactProps } from "./html.js";
import type { ExtensionEntry, ExtensionsPage, Member, StaffSubmissionRow } from "./types.js";

const ROLES: Record<string, Member["role"]> = { "0": "Student", "1": "Instructor", "2": "TA", "3": "Reader" };

function safeJson(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const s = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

export function parseRoster(html: string): Member[] {
  const $ = cheerio.load(html);
  const table = $("table.js-rosterTable").first();
  if (table.length === 0) {
    throw new ParseError("Could not read the roster", "table.js-rosterTable", "no such element");
  }
  let submissionsCol = -1;
  table.find("thead th").each((i, th) => {
    if (submissionsCol < 0 && /submission/i.test($(th).text())) submissionsCol = i;
  });

  const members: Member[] = [];
  table.find("tr.rosterRow").each((_, tr) => {
    const row = $(tr);
    const edit = row.find("button.rosterCell--editIcon").first();
    const cm = safeJson(edit.attr("data-cm"));
    const nameButton = row.find("button.js-rosterName").first();
    const userId = /user_id=(\d+)/.exec(nameButton.attr("data-url") ?? "")?.[1];
    const subs = submissionsCol >= 0 ? Number(row.find("td").eq(submissionsCol).text().trim()) : NaN;
    members.push({
      ...(userId && { userId }),
      fullName: s(cm.full_name) ?? nameButton.text().trim(),
      firstName: s(cm.first_name),
      lastName: s(cm.last_name),
      email: s(edit.attr("data-email")),
      role: ROLES[edit.attr("data-role") ?? ""] ?? "Unknown",
      studentId: s(cm.sid),
      submissions: Number.isFinite(subs) ? subs : undefined,
      sections: s(edit.attr("data-sections")),
    });
  });
  return members;
}

/** /courses/C/assignments/A/review_grades: one row per student submission. */
export function parseStaffSubmissions(html: string): StaffSubmissionRow[] {
  const $ = cheerio.load(html);
  const rows: StaffSubmissionRow[] = [];
  const table = $("table").filter((_, t) => $(t).find("td.table--primaryLink a").length > 0).first();
  table.find("tbody tr").each((_, tr) => {
    const cells = $(tr).find("td");
    const links = $(tr).find("td.table--primaryLink");
    const href = links.first().find("a").attr("href") ?? "";
    const id = /\/submissions\/(\d+)/.exec(href)?.[1];
    if (!id) return;
    const email = links.eq(1).text().trim();
    const icons = cells.filter((__, td) => /statusIcon-(active|inactive)/.test($(td).attr("class") ?? ""));
    const last = cells.last().attr("data-sort");
    const firstIcon = cells.index(icons.first());
    const scoreRaw = firstIcon > 0 ? cells.eq(firstIcon - 1).attr("data-sort") : undefined;
    const score = scoreRaw !== undefined && /^-?\d+(\.\d+)?$/.test(scoreRaw) ? Number(scoreRaw) : undefined;
    rows.push({
      submissionId: id,
      name: links.first().text().trim(),
      ...(email && { email }),
      ...(score !== undefined && Number.isFinite(score) && { score }),
      graded: /statusIcon-active/.test(icons.eq(0).attr("class") ?? ""),
      viewed: /statusIcon-active/.test(icons.eq(1).attr("class") ?? ""),
      ...(last && /^\d{4}-/.test(last) && { submittedAt: last }),
    });
  });
  return rows;
}

function zone(tz: unknown): string | undefined {
  if (tz && typeof tz === "object") return s((tz as Record<string, unknown>).identifier);
  return s(tz);
}

function settingValue(settings: Record<string, unknown>, key: string): string | undefined {
  const v = settings[key];
  return v && typeof v === "object" ? s((v as Record<string, unknown>).value) : undefined;
}

export function parseExtensions(html: string): ExtensionsPage {
  const $ = cheerio.load(html);
  if ($("table.js-overridesTable").length === 0 && !html.includes("AddExtension")) {
    throw new ParseError("Could not read the extensions page", "table.js-overridesTable", "no such element");
  }
  const extensions: ExtensionEntry[] = [];
  $("table.js-overridesTable tbody tr").each((_, tr) => {
    const el = $(tr).find('[data-react-class="EditExtension"]').first();
    const props = safeJson(el.attr("data-react-props"));
    const override = (props.override ?? {}) as Record<string, unknown>;
    const settings = (override.settings ?? {}) as Record<string, unknown>;
    const userId = override.user_id;
    if (userId === undefined || userId === null) return;
    extensions.push({
      userId: String(userId),
      name: s(props.studentName),
      releaseDate: settingValue(settings, "release_date"),
      dueDate: settingValue(settings, "due_date"),
      lateDueDate: settingValue(settings, "hard_due_date"),
      timezone: zone(props.timezone),
    });
  });

  const add = reactProps(html, "AddExtension");
  const students = Array.isArray(add?.students)
    ? (add.students as Array<Record<string, unknown>>).map((st) => ({
        userId: String(st.id),
        name: s(st.name),
        email: s(st.email),
      }))
    : [];
  const a = (add?.assignment ?? {}) as Record<string, unknown>;
  return {
    extensions,
    ...(add && {
      assignmentDates: { releaseDate: s(a.release_date), dueDate: s(a.due_date), lateDueDate: s(a.hard_due_date) },
    }),
    timezone: zone(add?.timezone) ?? extensions[0]?.timezone,
    students,
    csrfToken: csrfToken(html),
  };
}

/** /courses/C/questions/Q/submissions: grader names sit in every third cell starting at the third. */
export function parseGraders(html: string): string[] {
  const $ = cheerio.load(html);
  const names = new Set<string>();
  $("td").each((i, td) => {
    if (i % 3 !== 2) return;
    const t = $(td).text().trim();
    if (t) names.add(t);
  });
  return [...names];
}
