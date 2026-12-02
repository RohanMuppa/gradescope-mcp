/**
 * Read-side Gradescope API: every request goes through gradescopeFetch (cookie auth, one re-login on
 * a session 401) behind a shared rate limiter. Maps HTTP outcomes to typed errors.
 */

import { TTLCache } from "../utils/cache.js";
import { CACHE_TTLS } from "../utils/config.js";
import {
  AuthExpiredError,
  GradescopeError,
  NotAuthorizedError,
  RateLimitedError,
} from "../utils/errors.js";
import { TokenBucket } from "../utils/rate-limiter.js";
import type { FetchLike } from "./auth.js";
import { gradescopeFetch, isRoleDenied } from "./client.js";
import {
  hasStudentTable,
  parseStaffAssignments,
  parseStudentAssignments,
} from "./parse-assignments.js";
import { parseCourses } from "./parse-courses.js";
import { parseSubmissionJson } from "./parse-submission.js";
import type { Course, CourseRole, StaffAssignment, StudentAssignment, SubmissionDetail } from "./types.js";

export interface Limiter {
  consume(): Promise<void>;
}

export interface GsContext {
  fetch?: FetchLike;
  cache: TTLCache;
  /** Defaults to one request per second shared by the whole process. */
  limiter?: Limiter;
  /** Wait between 429 retries. Tests replace it. */
  sleep?: (ms: number) => Promise<void>;
}

const sharedBucket = new TokenBucket(2, 1, 0, 120);
export const sharedLimiter: Limiter = sharedBucket;
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const noLimit: Limiter = { consume: async () => undefined };

const ID = /^\d+$/;
export function assertId(label: string, value: string): void {
  if (!ID.test(value)) throw new GradescopeError("VALIDATION_ERROR", `${label} must be digits only`, { [label]: value });
}

/**
 * GET or write a gradescope.com path. Throws typed errors for 401 (role or session), 403, 404, 429.
 * 429 is retried twice, honouring Retry-After (capped at 60 s).
 */
export async function gsRequest(
  ctx: GsContext,
  path: string,
  init: RequestInit = {},
  what = "this page"
): Promise<Response> {
  const sleep = ctx.sleep ?? realSleep;
  for (let attempt = 0; ; attempt++) {
    await (ctx.limiter ?? sharedBucket).consume();
    let res: Response;
    try {
      res = await gradescopeFetch(path, init, { fetch: ctx.fetch });
    } catch (err) {
      if (err instanceof RateLimitedError && attempt < 2) {
        const wait = Math.min((err.details?.retryAfterMs as number | undefined) ?? 5000 * (attempt + 1), 60_000);
        await sleep(wait);
        continue;
      }
      throw err;
    }
    if (res.status === 401) {
      if (await isRoleDenied(res)) throw new NotAuthorizedError(what);
      throw new AuthExpiredError();
    }
    if (res.status === 403) throw new GradescopeError("FORBIDDEN", `Gradescope refused access to ${what}.`);
    if (res.status === 404) throw new GradescopeError("NOT_FOUND", `${what} was not found. Check the ids.`);
    return res;
  }
}

export async function getText(ctx: GsContext, path: string, what?: string, headers?: Record<string, string>): Promise<string> {
  const res = await gsRequest(ctx, path, headers ? { headers } : {}, what);
  return res.text();
}

export async function listCourses(ctx: GsContext): Promise<{ courses: Course[]; cached: boolean }> {
  const hit = ctx.cache.get("courses") as Course[] | undefined;
  if (hit) return { courses: hit, cached: true };
  const courses = parseCourses(await getText(ctx, "/account", "your account page"));
  ctx.cache.set("courses", courses, CACHE_TTLS.courses);
  return { courses, cached: false };
}

export type CourseAssignments =
  | { role: "student"; assignments: StudentAssignment[] }
  | { role: "staff"; assignments: StaffAssignment[] };

/** Works for either role: the course page itself tells which table it holds. */
export async function listCourseAssignments(ctx: GsContext, courseId: string): Promise<CourseAssignments & { cached: boolean }> {
  assertId("courseId", courseId);
  const key = `assignments:${courseId}`;
  const hit = ctx.cache.get(key) as CourseAssignments | undefined;
  if (hit) return { ...hit, cached: true };
  // The staff course home shows only a recent subset, so staff always read the full /assignments list.
  const knownStaff = (ctx.cache.get("courses") as Course[] | undefined)?.some((c) => c.courseId === courseId && c.role === "staff");
  let result: CourseAssignments | undefined;
  if (!knownStaff) {
    const html = await getText(ctx, `/courses/${courseId}`, `course ${courseId}`);
    if (hasStudentTable(html)) result = { role: "student", assignments: parseStudentAssignments(html) };
  }
  if (!result) {
    const html = await getText(ctx, `/courses/${courseId}/assignments`, `the assignment list of course ${courseId}`);
    result = { role: "staff", assignments: parseStaffAssignments(html) };
  }
  ctx.cache.set(key, result, CACHE_TTLS.assignments);
  return { ...result, cached: false };
}

export async function courseRole(ctx: GsContext, courseId: string): Promise<CourseRole | undefined> {
  const { courses } = await listCourses(ctx);
  return courses.find((c) => c.courseId === courseId)?.role;
}

/**
 * Submission JSON for one submission that already exists. Callers must only pass a submission id
 * taken from a link on the assignment list: a row with a Submit button has no submission yet and
 * opening its assignment page could start a timed quiz, so such rows never reach this function.
 */
export async function getSubmissionDetail(
  ctx: GsContext,
  courseId: string,
  assignmentId: string,
  submissionId: string
): Promise<SubmissionDetail> {
  assertId("courseId", courseId);
  assertId("assignmentId", assignmentId);
  assertId("submissionId", submissionId);
  const text = await getText(
    ctx,
    `/courses/${courseId}/assignments/${assignmentId}/submissions/${submissionId}.json?content=react`,
    "that submission",
    { Accept: "application/json, */*" }
  );
  return parseSubmissionJson(text, submissionId);
}
