/**
 * Normalises the submission JSON at /courses/C/assignments/A/submissions/S.json?content=react.
 * Key names were checked live on 2026-12-02 for a student's own PDF submission. Fields seen only
 * in other assignment types (text_files, autograder_results) are read defensively and covered
 * by synthetic fixtures only.
 */

import { ParseError } from "../utils/errors.js";
import type { AutograderResult, QuestionResult, RubricItem, SubmissionDetail, SubmissionFile } from "./types.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
function num(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function parseAutograder(raw: unknown): AutograderResult | undefined {
  if (!isObj(raw)) return undefined;
  const tests = arr(raw.tests ?? raw.test_cases).filter(isObj).map((t) => ({
    name: str(t.name) ?? str(t.title) ?? "test",
    status: str(t.status),
    score: num(t.score),
    maxScore: num(t.max_score ?? t.maxScore),
    output: str(t.output),
    hidden: t.visibility === "hidden" || t.hidden === true,
  }));
  const output = str(raw.output) ?? str(raw.stdout);
  return tests.length || output ? { tests, output } : undefined;
}

export function parseSubmissionJson(text: string, submissionId: string): SubmissionDetail {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new ParseError(
      "Gradescope returned something other than submission data",
      "JSON",
      text.trimStart().startsWith("<") ? "an HTML page" : "unparseable text",
      err instanceof Error ? err : undefined
    );
  }
  if (!isObj(json) || !isObj(json.assignment_submission) && !isObj(json.assignment)) {
    throw new ParseError("Unexpected submission data", "assignment_submission", "missing");
  }
  const sub = isObj(json.assignment_submission) ? json.assignment_submission : {};
  const assignment = isObj(json.assignment) ? json.assignment : {};
  const paths = isObj(json.paths) ? json.paths : {};
  const gradesVisible = json.grades_visible !== false;

  const rubricByQuestion = new Map<unknown, RubricItem[]>();
  for (const item of arr(json.rubric_items).filter(isObj)) {
    const list = rubricByQuestion.get(item.question_id) ?? [];
    list.push({ description: str(item.description) ?? "", points: num(item.weight) ?? 0, applied: item.present === true });
    rubricByQuestion.set(item.question_id, list);
  }
  const subsByQuestion = new Map<unknown, Obj>();
  for (const qs of arr(json.question_submissions).filter(isObj)) {
    if (qs.active === false) continue;
    subsByQuestion.set(qs.question_id, qs);
  }
  const questions: QuestionResult[] = arr(json.questions).filter(isObj).map((q) => {
    const qs = subsByQuestion.get(q.id);
    const comments = arr(qs?.evaluations)
      .filter(isObj)
      .map((e) => str(e.comment) ?? str(e.text))
      .filter((c): c is string => c !== undefined);
    return {
      title: str(q.numbered_title) ?? str(q.title) ?? `Question ${q.index ?? ""}`.trim(),
      ...(gradesVisible && { score: num(qs?.score) }),
      maxScore: num(q.weight),
      rubric: gradesVisible ? (rubricByQuestion.get(q.id) ?? []) : [],
      comments: gradesVisible ? comments : [],
    };
  });

  const pdf = isObj(json.pdf_attachment) ? json.pdf_attachment : undefined;
  const textFiles: SubmissionFile[] = arr(json.text_files).filter(isObj).flatMap((f) => {
    const file = isObj(f.file) ? f.file : f;
    const url = str(file.url);
    return url ? [{ name: str(file.filename) ?? str(f.filename) ?? str(file.name) ?? "file", url }] : [];
  });
  const imageUrls = arr(json.image_attachments).filter(isObj).flatMap((i) => (str(i.url) ? [str(i.url) as string] : []));
  const rawScore = num(sub.score);
  const current = isObj(json.current_user) ? json.current_user : {};

  return {
    submissionId,
    gradesVisible,
    ...(gradesVisible && rawScore !== undefined && { score: rawScore }),
    maxScore: num(assignment.total_points),
    status: str(sub.status),
    late: str(sub.lateness_in_words),
    ...(pdf && str(pdf.url) && { originalPdf: { url: str(pdf.url) as string, filename: str(pdf.filename) ?? "submission.pdf", pages: num(pdf.page_count) ?? 0 } }),
    textFiles,
    imageUrls,
    gradedPdfPath: str(paths.graded_pdf_path),
    templateUrl: str(assignment.template_url),
    exportAllowed: sub.export_allowed === true,
    questions,
    autograder: parseAutograder(json.autograder_results),
    regradeRequests: arr(json.regrade_requests).length,
    isStaffView: current.is_instructor === true || current.is_admin === true,
  };
}
