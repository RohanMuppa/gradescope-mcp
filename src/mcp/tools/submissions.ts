/**
 * Submission tools: list_submissions, get_assignment_submission, upload_submission.
 * Upload follows nyuoss/gradescope-api (MIT, see NOTICE): multipart POST with the course page's CSRF token.
 */

import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  assertId,
  getSubmissionDetail,
  getText,
  gsRequest,
  listCourseAssignments,
  type GsContext,
} from "../../gradescope/api.js";
import { csrfToken } from "../../gradescope/html.js";
import { parseStaffSubmissions } from "../../gradescope/parse-staff.js";
import type { StudentAssignment, SubmissionDetail } from "../../gradescope/types.js";
import { GradescopeError } from "../../utils/errors.js";
import { confirmField, guard, READ_ONLY, toolResponse, WRITES } from "../tool-helpers.js";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** The submission id of the student's own row. Rows without a submission link are never opened. */
export function ownSubmissionId(rows: StudentAssignment[], assignmentId: string): string {
  const row = rows.find((r) => r.assignmentId === assignmentId);
  if (!row) throw new GradescopeError("NOT_FOUND", `Assignment ${assignmentId} is not in this course's list.`);
  if (!row.submissionId) {
    throw new GradescopeError(
      "NOT_FOUND",
      `You have no submission for "${row.name}" yet. Nothing was opened, because opening an unsubmitted assignment could start a timed attempt.`
    );
  }
  return row.submissionId;
}

/** Describes a submission without any signed storage URL. */
export function describeSubmission(d: SubmissionDetail) {
  return {
    submissionId: d.submissionId,
    status: d.status,
    late: d.late,
    gradesVisible: d.gradesVisible,
    score: d.gradesVisible ? (d.score ?? null) : "not released",
    maxScore: d.maxScore,
    files: [
      ...(d.originalPdf ? [{ name: d.originalPdf.filename, kind: "uploaded PDF", pages: d.originalPdf.pages }] : []),
      ...d.textFiles.map((f) => ({ name: f.name, kind: "source file" })),
      ...d.imageUrls.map((_, i) => ({ name: `image ${i + 1}`, kind: "image page" })),
    ],
    gradedCopyAvailable: Boolean(d.gradedPdfPath) && d.exportAllowed && d.gradesVisible,
    assignmentTemplateAvailable: Boolean(d.templateUrl),
    questions: d.questions,
    ...(d.autograder && { autograder: d.autograder }),
    regradeRequests: d.regradeRequests,
  };
}

export function registerSubmissionTools(server: McpServer, ctx: GsContext): void {
  server.registerTool(
    "list_submissions",
    {
      title: "List submissions for an assignment",
      description:
        "Student: your own submission for the assignment (status, score, submission id). " +
        "Staff: every student's submission with name, email, score, graded and viewed flags (from the review-grades page). Read only.",
      inputSchema: z.object({ courseId: z.string().regex(/^\d+$/), assignmentId: z.string().regex(/^\d+$/) }),
      annotations: READ_ONLY,
    },
    ({ courseId, assignmentId }) =>
      guard(async () => {
        assertId("assignmentId", assignmentId);
        const listing = await listCourseAssignments(ctx, courseId);
        if (listing.role === "student") {
          const row = listing.assignments.find((r) => r.assignmentId === assignmentId);
          if (!row) throw new GradescopeError("NOT_FOUND", `Assignment ${assignmentId} is not in this course's list.`);
          return toolResponse({ role: "student", submissions: row.submissionId ? [row] : [], note: row.submissionId ? undefined : "No submission yet." });
        }
        const rows = parseStaffSubmissions(
          await getText(ctx, `/courses/${courseId}/assignments/${assignmentId}/review_grades`, "the submission list")
        );
        return toolResponse({ role: "staff", count: rows.length, submissions: rows });
      })
  );

  server.registerTool(
    "get_assignment_submission",
    {
      title: "Get one submission with files, score and rubric",
      description:
        "Details of one submission: uploaded files (names only), score per question, rubric items applied, comments, autograder results, and whether a graded copy PDF exists. " +
        "Student: give courseId and assignmentId (your own submission is found for you; if you have none, nothing is opened). " +
        "Staff: also give submissionId or studentEmail. Unreleased scores read \"not released\", never 0. Read only. Use download_course_content to save the files.",
      inputSchema: z.object({
        courseId: z.string().regex(/^\d+$/),
        assignmentId: z.string().regex(/^\d+$/),
        submissionId: z.string().regex(/^\d+$/).optional().describe("Staff only."),
        studentEmail: z.string().optional().describe("Staff only: find the student's submission by email."),
      }),
      annotations: READ_ONLY,
    },
    ({ courseId, assignmentId, submissionId, studentEmail }) =>
      guard(async () => {
        const listing = await listCourseAssignments(ctx, courseId);
        let sid: string | undefined = submissionId;
        if (listing.role === "student") {
          sid = ownSubmissionId(listing.assignments, assignmentId);
        } else if (!sid) {
          if (!studentEmail) throw new GradescopeError("VALIDATION_ERROR", "Staff must give submissionId or studentEmail.");
          const rows = parseStaffSubmissions(
            await getText(ctx, `/courses/${courseId}/assignments/${assignmentId}/review_grades`, "the submission list")
          );
          sid = rows.find((r) => r.email?.toLowerCase() === studentEmail.toLowerCase())?.submissionId;
          if (!sid) throw new GradescopeError("NOT_FOUND", "No submission found for that email.");
        }
        const detail = await getSubmissionDetail(ctx, courseId, assignmentId, sid);
        return toolResponse({ role: listing.role, ...describeSubmission(detail) });
      })
  );

  server.registerTool(
    "upload_submission",
    {
      title: "Upload a submission (student)",
      description:
        "WRITE: submit files to a programming or file-upload assignment as the signed-in student. This cannot be undone and may count as a late or final submission. " +
        "Before setting confirm to true, show the user the assignment name, due date and the exact file list, and get a clear yes. With confirm false (the default) nothing is sent and you get a preview. " +
        "Files are absolute local paths. Total size limit 100 MB. Do not use for timed quizzes unless the user explicitly asks.",
      inputSchema: z.object({
        courseId: z.string().regex(/^\d+$/),
        assignmentId: z.string().regex(/^\d+$/),
        files: z.array(z.string().min(1)).min(1).max(50).describe("Absolute paths of the files to upload."),
        leaderboardName: z.string().optional().describe("Only for assignments with a leaderboard."),
        confirm: confirmField(),
      }),
      annotations: WRITES,
    },
    ({ courseId, assignmentId, files, leaderboardName, confirm }) =>
      guard(async () => {
        assertId("assignmentId", assignmentId);
        const listing = await listCourseAssignments(ctx, courseId);
        if (listing.role !== "student") {
          throw new GradescopeError("VALIDATION_ERROR", "upload_submission is for student courses. This is a staff course.");
        }
        const row = listing.assignments.find((r) => r.assignmentId === assignmentId);
        if (!row) throw new GradescopeError("NOT_FOUND", `Assignment ${assignmentId} is not in this course's list.`);

        const infos: Array<{ path: string; name: string; bytes: number }> = [];
        for (const path of files) {
          if (!isAbsolute(path)) throw new GradescopeError("VALIDATION_ERROR", `Use an absolute path: ${path}`);
          const s = await stat(path).catch(() => null);
          if (!s?.isFile()) throw new GradescopeError("VALIDATION_ERROR", `Not a file: ${path}`);
          infos.push({ path, name: basename(path), bytes: s.size });
        }
        const total = infos.reduce((n, f) => n + f.bytes, 0);
        if (total > MAX_UPLOAD_BYTES) throw new GradescopeError("VALIDATION_ERROR", "These files add up to more than 100 MB, Gradescope's limit.");

        const preview = {
          assignment: row.name,
          dueDate: row.dueDate,
          lateDueDate: row.lateDueDate,
          currentStatus: row.statusText || row.status,
          alreadySubmitted: row.submissionId !== null,
          files: infos.map((f) => ({ name: f.name, bytes: f.bytes })),
          warning: row.canSubmit || row.submissionId ? undefined : "Gradescope shows no Submit button for this assignment, so it may be closed.",
        };
        if (!confirm) {
          return toolResponse({ changed: false, message: "Preview only. Nothing was uploaded. Ask the user, then call again with confirm true.", preview });
        }

        const page = await getText(ctx, `/courses/${courseId}`, "the course page");
        const token = csrfToken(page);
        if (!token) throw new GradescopeError("PARSE_FAILED", "Could not find Gradescope's security token on the course page.");
        const form = new FormData();
        form.set("utf8", "✓");
        form.set("authenticity_token", token);
        form.set("submission[method]", "upload");
        for (const f of infos) form.append("submission[files][]", new File([await readFile(f.path)], f.name));
        if (leaderboardName) form.set("submission[leaderboard_name]", leaderboardName);
        const res = await gsRequest(
          ctx,
          `/courses/${courseId}/assignments/${assignmentId}/submissions`,
          { method: "POST", body: form, headers: { Referer: `https://www.gradescope.com/courses/${courseId}` } },
          "the upload"
        );
        const location = res.headers.get("location") ?? "";
        const created = /\/assignments\/\d+\/submissions\/(\d+)/.exec(location)?.[1];
        if (!(res.status >= 300 && res.status < 400) || !created) {
          throw new GradescopeError(
            "UNKNOWN_ERROR",
            "Gradescope did not accept the upload. The assignment may be closed or past its late deadline, or the file type may not be allowed. Nothing was submitted as far as the response shows."
          );
        }
        ctx.cache.delete(`assignments:${courseId}`);
        return toolResponse({ changed: true, message: "Uploaded.", submissionId: created, preview });
      })
  );
}
