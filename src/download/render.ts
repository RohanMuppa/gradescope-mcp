/**
 * Plain-text renderings written next to the downloaded files.
 */

import type { StudentAssignment, SubmissionDetail } from "../gradescope/types.js";

const fmt = (n: number | undefined) => (n === undefined ? "-" : String(n));

export function scoreAndRubricMd(a: StudentAssignment, d: SubmissionDetail): string {
  const lines = [`# ${a.name}`, ""];
  lines.push(`Score: ${d.score !== undefined ? `${d.score} / ${fmt(d.maxScore)}` : "not released"}`);
  if (d.late) lines.push(`Lateness: ${d.late}`);
  if (a.dueDate) lines.push(`Due: ${a.dueDate}`);
  if (d.regradeRequests) lines.push(`Regrade requests: ${d.regradeRequests}`);
  for (const q of d.questions) {
    lines.push("", `## ${q.title}`, `Points: ${fmt(q.score)} / ${fmt(q.maxScore)}`);
    for (const r of q.rubric.filter((x) => x.applied)) lines.push(`- [x] ${r.description} (${r.points >= 0 ? "+" : ""}${r.points})`);
    const unapplied = q.rubric.filter((x) => !x.applied);
    if (unapplied.length) lines.push("", "Not applied:", ...unapplied.map((r) => `- [ ] ${r.description} (${r.points >= 0 ? "+" : ""}${r.points})`));
    for (const c of q.comments) lines.push("", `Comment: ${c}`);
  }
  lines.push("", "_Saved from Gradescope. Rubric visibility is set by your instructor._", "");
  return lines.join("\n");
}

export function autograderMd(a: StudentAssignment, d: SubmissionDetail): string {
  const r = d.autograder;
  const lines = [`# ${a.name}: autograder output`, ""];
  for (const t of r?.tests ?? []) {
    if (t.hidden) {
      lines.push(`- ${t.name}: hidden test`);
      continue;
    }
    const score = t.score !== undefined ? ` (${t.score}${t.maxScore !== undefined ? ` / ${t.maxScore}` : ""})` : "";
    lines.push(`- ${t.name}: ${t.status ?? "no status"}${score}`);
    if (t.output) lines.push("", "```", t.output, "```", "");
  }
  if (r?.output) lines.push("", "## Output", "", "```", r.output, "```");
  return lines.join("\n") + "\n";
}

export interface SummaryRow {
  course: string;
  assignment: string;
  outcomes: Record<string, string>;
}

export interface SummaryData {
  when: string;
  root: string;
  stopped?: string;
  counts: Record<string, number>;
  bytes: number;
  rows: SummaryRow[];
  problems: Array<{ course: string; assignment?: string; what: string; reason: string }>;
  skippedCourses: Array<{ courseId: string; reason: string }>;
}

const KIND_LABEL: Record<string, string> = {
  assignment_pdf: "Assignment PDF",
  submission: "My submission",
  graded_copy: "Graded copy",
  score_and_rubric: "Score and rubric",
  autograder: "Autograder",
};

export function summaryMd(s: SummaryData): string {
  const c = s.counts;
  const lines = [
    `# Gradescope download, ${s.when}`,
    `Folder: ${s.root}`,
    `Run: ${s.stopped ? `stopped (${s.stopped}). Run again to continue; saved files are skipped.` : "complete"}`,
    `Saved ${c.downloaded} files (${(s.bytes / 1048576).toFixed(1)} MB). Already had ${c.skipped}. Refreshed ${c.refreshed}. Waiting on grades: ${c.pending}. Not available: ${c.not_available}. Problems: ${c.failed}. Not attempted: ${c.not_attempted}.`,
    "",
  ];
  let current = "";
  for (const row of s.rows) {
    if (row.course !== current) {
      current = row.course;
      lines.push(`## ${current}`, "");
    }
    lines.push(`- ${row.assignment}: ${Object.entries(row.outcomes).map(([k, v]) => `${KIND_LABEL[k] ?? k} ${v}`).join("; ")}`);
  }
  if (s.problems.length) lines.push("", "## Problems", ...s.problems.map((p) => `- ${p.course}${p.assignment ? ` / ${p.assignment}` : ""}: ${p.what} (${p.reason})`));
  if (s.skippedCourses.length) lines.push("", "## Not saved on purpose", ...s.skippedCourses.map((p) => `- ${p.courseId}: ${p.reason}`));
  return lines.join("\n") + "\n";
}
