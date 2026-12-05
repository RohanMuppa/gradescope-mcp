/**
 * download_course_content engine. Plans from the course and assignment lists, then walks the assignments
 * one request at a time. Idempotent by Gradescope id: a re-run of a fully saved course costs two requests,
 * a file we wrote and the user has not touched may be refreshed, a file the user edited or created is never
 * overwritten, and one failing item never stops the run (only a lost sign-in does).
 */

import { join, posix } from "node:path";
import { mkdir } from "node:fs/promises";
import { LOGIN_COMMAND } from "../auth/session.js";
import { BASE_URL } from "../gradescope/auth.js";
import {
  getSubmissionDetail,
  listCourseAssignments,
  listCourses,
  type GsContext,
} from "../gradescope/api.js";
import { resolveTerm, termsInOrder } from "../gradescope/parse-courses.js";
import { listedHandout, type Course, type StaffAssignment, type StudentAssignment, type SubmissionDetail } from "../gradescope/types.js";
import { GradescopeError } from "../utils/errors.js";
import {
  exists,
  loadManifest,
  saveManifest,
  untouched,
  type ArtifactKind,
  type AssignmentState,
  type Manifest,
  type SavedFile,
} from "./manifest.js";
import { fetchGradescopeFile, fetchSigned, resolveRoot, writeAtomic } from "./files.js";
import { safeName, uniqueName } from "./names.js";
import { autograderMd, scoreAndRubricMd, summaryMd, type SummaryData, type SummaryRow } from "./render.js";

export interface DownloadOptions {
  courseIds?: string[];
  term?: string;
  allCourses?: boolean;
  includeStaffCourses?: boolean;
  include: ArtifactKind[];
  downloadPath?: string;
  existing: "skip" | "keep_both";
  dryRun: boolean;
  writeSummary?: boolean;
  maxFiles: number;
  maxMinutes: number;
  maxTotalMB: number;
}

export type Outcome = "downloaded" | "skipped" | "refreshed" | "pending" | "not_available" | "failed" | "not_attempted";

export interface Progress {
  done: number;
  total: number;
  message: string;
}

export interface RunDeps {
  ctx: GsContext;
  home?: string;
  now?: () => number;
  onProgress?: (p: Progress) => void;
}

export interface DownloadResult {
  summary: string;
  root: string;
  dryRun: boolean;
  counts: Record<Outcome | "courses" | "assignments", number>;
  bytes: number;
  stopped?: "auth" | "deadline" | "max_files" | "max_total_bytes";
  problems: Array<{ course: string; assignment?: string; what: string; reason: string }>;
  skippedCourses: Array<{ courseId: string; reason: string }>;
  summaryFile?: string;
  unsubmitted: Array<{ course: string; assignment: string; handout: Outcome | "no_link" | "excluded" }>;
  plan?: Array<{ course: string; term: string; role: string; assignments: Array<{ name: string; action: string }> }>;
}

const REFRESHABLE: ArtifactKind[] = ["graded_copy", "score_and_rubric", "autograder"];
const UNAVAILABLE_RECHECK_MS = 7 * 24 * 3600 * 1000;
const FLUSH_EVERY = 25;
const running = new Set<string>();

class StopRun extends Error {
  constructor(public readonly reason: NonNullable<DownloadResult["stopped"]>) {
    super(reason);
  }
}

const fingerprint = (a: StudentAssignment) => [a.status, a.score, a.maxScore, a.submissionId, a.statusText].join("|");

function selectCourses(courses: Course[], opts: DownloadOptions) {
  const skipped: DownloadResult["skippedCourses"] = [];
  if (!opts.courseIds?.length && !opts.term && !opts.allCourses) {
    throw new GradescopeError("VALIDATION_ERROR", "Say which courses: courseIds, term, or allCourses. Ask the user; never guess 'all'.");
  }
  const wanted = new Set<string>();
  for (const id of opts.courseIds ?? []) {
    if (courses.some((c) => c.courseId === id)) wanted.add(id);
    else skipped.push({ courseId: id, reason: "not one of your courses" });
  }
  if (opts.term) {
    const term = resolveTerm(courses, opts.term);
    if (!term) skipped.push({ courseId: `term:${opts.term}`, reason: `no term called "${opts.term}"` });
    else courses.filter((c) => c.term === term).forEach((c) => wanted.add(c.courseId));
  }
  if (opts.allCourses) courses.forEach((c) => wanted.add(c.courseId));
  const chosen: Course[] = [];
  for (const c of courses) {
    if (!wanted.has(c.courseId)) continue;
    if (c.role === "staff" && !opts.includeStaffCourses) {
      skipped.push({ courseId: c.courseId, reason: `you are staff (instructor, TA or reader) in ${c.shortName}; pass includeStaffCourses to include it` });
      continue;
    }
    chosen.push(c);
  }
  const order = termsInOrder(courses);
  chosen.sort((a, b) => order.indexOf(a.term) - order.indexOf(b.term));
  return { chosen, skipped };
}

function courseFolder(course: Course, manifest: Manifest): string {
  const existing = manifest.courses[course.courseId]?.folder;
  if (existing) return existing;
  const term = safeName(course.term, "No term");
  const label = course.name ? `${course.shortName} - ${course.name}` : course.shortName;
  let name = safeName(label, `Course ${course.courseId}`);
  const taken = Object.values(manifest.courses).map((c) => c.folder);
  if (taken.includes(posix.join(term, name))) name = safeName(`${name} (${course.courseId})`);
  return posix.join(term, name);
}

export async function runDownload(opts: DownloadOptions, deps: RunDeps): Promise<DownloadResult> {
  const { ctx } = deps;
  const now = deps.now ?? Date.now;
  const root = resolveRoot(opts.downloadPath, deps.home);
  if (!opts.dryRun) {
    if (running.has(root)) throw new GradescopeError("VALIDATION_ERROR", "A download into this folder is already running. Wait for it to finish.");
    running.add(root);
  }
  const started = now();
  const result: DownloadResult = {
    summary: "",
    root,
    dryRun: opts.dryRun,
    counts: { courses: 0, assignments: 0, downloaded: 0, skipped: 0, refreshed: 0, pending: 0, not_available: 0, failed: 0, not_attempted: 0 },
    bytes: 0,
    problems: [],
    skippedCourses: [],
    unsubmitted: [],
  };
  const rows: SummaryRow[] = [];
  const allProblems: DownloadResult["problems"] = [];
  let manifest: Manifest = { version: 1, courses: {} };
  let files = 0;
  let sinceFlush = 0;
  const maxBytes = opts.maxTotalMB * 1048576;

  const count = (o: Outcome) => (result.counts[o] += 1);
  const problem = (course: string, assignment: string | undefined, what: string, err: unknown) => {
    allProblems.push({ course, assignment, what, reason: err instanceof Error ? err.message : String(err) });
  };
  const checkCaps = () => {
    if (now() - started > opts.maxMinutes * 60_000) throw new StopRun("deadline");
    if (files >= opts.maxFiles) throw new StopRun("max_files");
    if (result.bytes >= maxBytes) throw new StopRun("max_total_bytes");
  };

  try {
    if (!opts.dryRun) {
      await mkdir(root, { recursive: true });
      manifest = await loadManifest(root);
    }
    const { courses } = await listCourses(ctx);
    const { chosen, skipped } = selectCourses(courses, opts);
    result.skippedCourses = skipped;

    interface Job {
      course: Course;
      folder: string;
      row: StudentAssignment;
      unsubmitted?: DownloadResult["unsubmitted"][number];
    }
    const jobs: Job[] = [];
    const plan: NonNullable<DownloadResult["plan"]> = [];
    for (const course of chosen) {
      const label = `${course.shortName} ${course.name}`.trim();
      try {
        const listing = await listCourseAssignments(ctx, course.courseId);
        result.counts.courses += 1;
        const folder = courseFolder(course, manifest);
        if (listing.role === "staff") {
          plan.push({ course: label, term: course.term, role: "staff", assignments: listing.assignments.map((a) => ({ name: a.name, action: "list saved to Assignments.md" })) });
          if (!opts.dryRun) await saveStaffList(root, folder, listing.assignments, count);
          continue;
        }
        const planned: NonNullable<DownloadResult["plan"]>[number]["assignments"] = [];
        for (const row of listing.assignments) {
          result.counts.assignments += 1;
          if (!row.submissionId) {
            const handout = row.assignmentId && row[listedHandout];
            const requested = opts.include.includes("assignment_pdf");
            const unsubmitted: DownloadResult["unsubmitted"][number] = {
              course: label, assignment: row.name, handout: !requested ? "excluded" : handout ? "not_attempted" : "no_link",
            };
            result.unsubmitted.push(unsubmitted);
            if (requested && handout) {
              planned.push({ name: row.name, action: "will check shared handout only (assignment page stays closed)" });
              jobs.push({ course, folder, row, unsubmitted });
              continue;
            }
            planned.push({ name: row.name, action: row.canSubmit ? "skipped: not submitted yet (not opened)" : "skipped: nothing submitted" });
            rows.push({ course: label, assignment: row.name, outcomes: { submission: "not available (no submission)" } });
            count("not_available");
            continue;
          }
          planned.push({ name: row.name, action: `will check ${opts.include.join(", ")}` });
          jobs.push({ course, folder, row });
        }
        plan.push({ course: label, term: course.term, role: "student", assignments: planned });
      } catch (err) {
        if (err instanceof GradescopeError && (err.code === "AUTH_REQUIRED" || err.code === "AUTH_EXPIRED")) throw new StopRun("auth");
        problem(label, undefined, "could not read the assignment list", err);
        count("failed");
      }
    }

    if (opts.dryRun) {
      result.plan = plan;
      result.counts.not_attempted = jobs.length;
      return result;
    }

    let done = 0;
    for (const job of jobs) {
      const label = `${job.course.shortName} ${job.course.name}`.trim();
      try {
        checkCaps();
      } catch (err) {
        if (err instanceof StopRun) {
          result.stopped = err.reason;
          result.counts.not_attempted += jobs.length - done;
          break;
        }
        throw err;
      }
      const outcomes: Partial<Record<ArtifactKind, string>> = {};
      try {
        await processJob(job, outcomes);
      } catch (err) {
        if (err instanceof StopRun) {
          result.stopped = err.reason;
          result.counts.not_attempted += jobs.length - done;
          break;
        }
        throw err;
      }
      rows.push({ course: label, assignment: job.row.name, outcomes: outcomes as Record<string, string> });
      done += 1;
      deps.onProgress?.({ done, total: jobs.length, message: `${job.course.shortName}: ${job.row.name} (${done} of ${jobs.length})` });
      if (++sinceFlush >= FLUSH_EVERY) {
        sinceFlush = 0;
        await saveManifest(root, manifest);
      }
    }

    async function processJob(job: Job, outcomes: Partial<Record<ArtifactKind, string>>): Promise<void> {
      const { course, row } = job;
      const kinds: ArtifactKind[] = job.unsubmitted ? ["assignment_pdf"] : opts.include;
      const label = `${course.shortName} ${course.name}`.trim();
      const cState = (manifest.courses[course.courseId] ??= { term: course.term, folder: job.folder, assignments: {} });
      const aid = row.assignmentId as string;
      const sibling = Object.entries(cState.assignments).filter(([id]) => id !== aid).map(([, s]) => s.folder);
      const state: AssignmentState = (cState.assignments[aid] ??= {
        folder: uniqueName(safeName(row.name, `Assignment ${aid}`), sibling),
        name: row.name,
        fingerprint: "",
        artifacts: {},
        pending: {},
        unavailable: {},
      });
      state.name = row.name;
      const fp = fingerprint(row);
      const rel = (name: string) => posix.join(cState.folder, state.folder, name);

      const record = (kind: ArtifactKind, o: Outcome, text: string) => {
        if (job.unsubmitted) job.unsubmitted.handout = o;
        outcomes[kind] = text;
        count(o);
      };

      if (state.fingerprint === fp && (job.unsubmitted || Object.keys(state.pending).length === 0) && (await fastPathOk(state, kinds, root, now()))) {
        for (const k of kinds) {
          const un = state.unavailable[k];
          if (un) record(k, "not_available", `not available (${un.reason})`);
          else record(k, "skipped", "already saved");
        }
        return;
      }

      let detail: SubmissionDetail | undefined;
      try {
        checkCaps();
        if (row.submissionId) detail = await getSubmissionDetail(ctx, course.courseId, aid, row.submissionId);
      } catch (err) {
        if (err instanceof StopRun) throw err;
        if (err instanceof GradescopeError && (err.code === "AUTH_REQUIRED" || err.code === "AUTH_EXPIRED")) throw new StopRun("auth");
        problem(label, row.name, "open submission", err);
        for (const k of opts.include) record(k, "failed", "failed");
        return;
      }

      const changed = state.fingerprint !== fp;
      state.pending = {};
      let anyFailed = false;

      type Part = { name: string; get: () => Promise<Uint8Array | string>; expectPdf?: boolean };
      const place = async (kind: ArtifactKind, parts: Part[]): Promise<void> => {
        const savedOld = state.artifacts[kind] ?? [];
        const savedNew: SavedFile[] = [];
        let wrote = 0;
        let refreshed = 0;
        let kept = 0;
        for (const part of parts) {
          const relPath = rel(part.name);
          const dest = join(root, ...relPath.split("/"));
          const old = savedOld.find((s) => s.path === relPath);
          let target = relPath;
          let overwrite = false;
          if (await exists(dest)) {
            if (!old) {
              kept += 1;
              continue;
            }
            if (await untouched(root, old)) {
              if (REFRESHABLE.includes(kind) && changed) overwrite = true;
              else {
                kept += 1;
                savedNew.push(old);
                continue;
              }
            } else if (opts.existing === "keep_both" && REFRESHABLE.includes(kind) && changed) {
              const dir = posix.dirname(relPath);
              const base = posix.basename(relPath);
              const dot = base.lastIndexOf(".");
              const stem = dot > 0 ? base.slice(0, dot) : base;
              const ext = dot > 0 ? base.slice(dot) : "";
              let n = 1;
              while (await exists(join(root, ...posix.join(dir, `${stem} (${n})${ext}`).split("/")))) n += 1;
              target = posix.join(dir, `${stem} (${n})${ext}`);
            } else {
              kept += 1;
              savedNew.push(old);
              continue;
            }
          }
          checkCaps();
          const data = await part.get();
          const meta = await writeAtomic(join(root, ...target.split("/")), data);
          files += 1;
          result.bytes += meta.size;
          savedNew.push({ path: target, ...meta });
          if (overwrite) refreshed += 1;
          else wrote += 1;
        }
        state.artifacts[kind] = savedNew;
        if (wrote) record(kind, "downloaded", `saved (${wrote})`);
        else if (refreshed) record(kind, "refreshed", "refreshed");
        else record(kind, "skipped", kept ? "already there" : "already saved");
      };

      const unavailable = (kind: ArtifactKind, reason: string) => {
        state.unavailable[kind] = { reason, at: now() };
        record(kind, "not_available", `not available (${reason})`);
      };
      const pending = (kind: ArtifactKind, reason: string) => {
        state.pending[kind] = reason;
        record(kind, "pending", `waiting: ${reason}`);
      };

      for (const kind of kinds) {
        try {
          delete state.unavailable[kind];
          if (!detail) {
            const url = new URL(row[listedHandout]!, BASE_URL);
            await place(kind, [{
              name: "Assignment.pdf",
              get: () => url.origin === BASE_URL
                ? fetchGradescopeFile(ctx, url.pathname + url.search, { expectPdf: true })
                : fetchSigned(ctx, url.href, { expectPdf: true }),
            }]);
          } else if (kind === "assignment_pdf") {
            if (!detail.templateUrl) unavailable(kind, "instructor did not share the template");
            else {
              const url = detail.templateUrl;
              await place(kind, [{ name: "Assignment.pdf", expectPdf: true, get: () => fetchSigned(ctx, url, { expectPdf: true }) }]);
            }
          } else if (kind === "submission") {
            if (detail.originalPdf) {
              const url = detail.originalPdf.url;
              await place(kind, [{ name: "My submission.pdf", expectPdf: true, get: () => fetchSigned(ctx, url, { expectPdf: true }) }]);
            } else if (detail.textFiles.length) {
              const names: string[] = [];
              const parts: Part[] = detail.textFiles.map((f) => {
                const name = uniqueName(safeName(f.name, "file"), names);
                names.push(name);
                return { name: detail.textFiles.length > 1 ? `My submission/${name}` : name, get: () => fetchSigned(ctx, f.url) };
              });
              await place(kind, parts);
            } else if (detail.imageUrls.length) unavailable(kind, "image-only submissions are not saved");
            else unavailable(kind, "no uploaded file found");
          } else if (kind === "graded_copy") {
            if (!detail.gradesVisible) pending(kind, "grades not released");
            else if (!detail.gradedPdfPath || !detail.exportAllowed) unavailable(kind, "instructor does not allow graded copy download");
            else {
              const path = detail.gradedPdfPath;
              await place(kind, [{ name: "Graded copy.pdf", expectPdf: true, get: () => fetchGradescopeFile(ctx, path, { expectPdf: true }) }]);
            }
          } else if (kind === "score_and_rubric") {
            if (!detail.gradesVisible) pending(kind, "grades not released");
            else await place(kind, [{ name: "Score and rubric.md", get: async () => scoreAndRubricMd(row, detail) }]);
          } else if (kind === "autograder") {
            if (!detail.autograder) unavailable(kind, "no autograder results");
            else await place(kind, [{ name: "Autograder output.md", get: async () => autograderMd(row, detail) }]);
          }
        } catch (err) {
          if (err instanceof StopRun) throw err;
          if (err instanceof GradescopeError && (err.code === "AUTH_REQUIRED" || err.code === "AUTH_EXPIRED")) throw new StopRun("auth");
          anyFailed = true;
          problem(label, row.name, `save ${kind.replace(/_/g, " ")}`, err);
          record(kind, "failed", "failed");
        }
      }
      state.fingerprint = anyFailed ? "" : fp;
    }
  } catch (err) {
    if (err instanceof StopRun) result.stopped = err.reason;
    else throw err;
  } finally {
    if (!opts.dryRun) running.delete(root);
    result.problems = allProblems.slice(0, 20);
    if (!opts.dryRun) {
      try {
        const data: SummaryData = {
          when: new Date(now()).toISOString().slice(0, 16).replace("T", " "),
          root,
          stopped: result.stopped,
          counts: result.counts,
          bytes: result.bytes,
          rows,
          problems: allProblems,
          skippedCourses: result.skippedCourses,
        };
        await mkdir(root, { recursive: true });
        await saveManifest(root, manifest);
        if (opts.writeSummary !== false) {
          const md = join(root, "Gradescope download summary.md");
          await writeAtomic(md, summaryMd(data));
          await writeAtomic(join(root, "Gradescope download summary.json"), JSON.stringify({ ...data, rows }, null, 2));
          result.summaryFile = md;
        }
      } catch {
        // the run's own result is still returned
      }
    }
    result.summary = describe(result);
  }
  return result;
}

async function fastPathOk(state: AssignmentState, include: ArtifactKind[], root: string, nowMs: number): Promise<boolean> {
  for (const kind of include) {
    const saved = state.artifacts[kind];
    if (saved?.length) {
      for (const f of saved) if (!(await exists(join(root, ...f.path.split("/"))))) return false;
      continue;
    }
    const un = state.unavailable[kind];
    if (!un || nowMs - un.at > UNAVAILABLE_RECHECK_MS) return false;
  }
  return true;
}

async function saveStaffList(
  root: string,
  folder: string,
  list: StaffAssignment[],
  count: (o: Outcome) => void
): Promise<void> {
  const dest = join(root, ...folder.split("/"), "Assignments.md");
  if (await exists(dest)) {
    count("skipped");
    return;
  }
  const lines = ["# Assignments (staff view)", "", ...list.map((a) => `- ${a.name}: due ${a.dueDate ?? "-"} ${a.timezone ?? ""}, ${a.totalPoints ?? "-"} points${a.isPublished === false ? ", unpublished" : ""}`), ""];
  await writeAtomic(dest, lines.join("\n"));
  count("downloaded");
}

function describe(r: DownloadResult): string {
  const c = r.counts;
  if (r.dryRun) {
    return `Dry run: nothing was downloaded or created. ${c.courses} course(s) planned, ${c.assignments} assignment(s) listed, ${c.not_attempted} would be checked (about one request each, roughly ${Math.ceil(c.not_attempted / 60)} minute(s)). Skipped courses: ${r.skippedCourses.length}.`;
  }
  const parts = [
    `Saved ${c.downloaded} file(s) (${(r.bytes / 1048576).toFixed(1)} MB) into ${r.root}.`,
    `Already had ${c.skipped}. Refreshed ${c.refreshed}. Waiting on grades or not released: ${c.pending}. Not available: ${c.not_available}. Problems: ${c.failed}.`,
  ];
  if (r.stopped === "auth") parts.push(`Stopped because the Gradescope sign-in was lost. Sign in again with \`${LOGIN_COMMAND}\`, then run again to continue.`);
  else if (r.stopped) parts.push(`Stopped early (${r.stopped.replace(/_/g, " ")}). ${c.not_attempted} assignment(s) not attempted. Run again to continue; saved files are skipped.`);
  if (r.unsubmitted.length) parts.push(`${r.unsubmitted.length} assignment(s) have no submission. See unsubmitted for handout status.`);
  if (r.summaryFile) parts.push(`A summary is in ${r.summaryFile}.`);
  return parts.join(" ");
}
