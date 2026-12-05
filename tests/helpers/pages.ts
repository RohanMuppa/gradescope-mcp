/**
 * Synthetic Gradescope pages and JSON, built from the structures recorded live on 2026-12-02
 * (see tests/fixtures/real for the real student pages). No real names, ids or scores.
 */

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const reactDiv = (component: string, props: unknown) =>
  `<div data-react-class="${component}" data-react-props="${esc(JSON.stringify(props))}"></div>`;

const page = (body: string) =>
  `<html><head><meta name="csrf-token" content="CSRF-TOKEN-1" /></head><body>${body}</body></html>`;

export interface StudentRow {
  courseId: string;
  assignmentId: string;
  name: string;
  submissionId?: string;
  score?: string;
  statusText?: string;
  submitButton?: boolean;
  templateUrl?: string;
  release?: string;
  due?: string;
  lateDue?: string;
}

export function studentCoursePage(rows: StudentRow[]): string {
  const trs = rows
    .map((r) => {
      const head = r.submitButton
        ? `<th class="table--primaryLink" role="rowheader" scope="row"><button class="js-submitAssignment" data-assignment-id="${r.assignmentId}" data-template-url="${esc(r.templateUrl ?? "")}" type="button">${r.name}</button></th>`
        : r.submissionId
          ? `<th class="table--primaryLink" role="rowheader" scope="row"><a aria-label="View Assignment" href="/courses/${r.courseId}/assignments/${r.assignmentId}/submissions/${r.submissionId}">${r.name}</a></th>`
          : `<th class="table--primaryLink" role="rowheader" scope="row">${r.name}</th>`;
      const status = r.score
        ? `<div class="submissionStatus--score">${r.score}</div>`
        : r.statusText
          ? `<div class="submissionStatus--text">${r.statusText}</div>`
          : "";
      const times = r.due
        ? `<time class="submissionTimeChart--releaseDate" datetime="${r.release ?? r.due}">Released</time><time class="submissionTimeChart--dueDate" datetime="${r.due}">Due</time>` +
          (r.lateDue ? `<time class="submissionTimeChart--dueDate" datetime="${r.lateDue}">Late Due</time>` : "")
        : "";
      return `<tr role="row">${head}<td class="submissionStatus">${status}</td><td><div class="submissionTimeChart">${times}</div></td></tr>`;
    })
    .join("");
  return page(
    `<table class="table" id="assignments-student-table"><thead><tr role="row"><th>Name</th></tr></thead><tbody>${trs}</tbody></table>` +
      `<table class="dropzonePreview"><tbody><tr role="row"><td>drop files</td></tr></tbody></table>`
  );
}

export interface AccountCourse {
  id: string;
  short: string;
  name: string;
  assignments?: number;
}
export interface AccountTerm {
  term: string;
  courses: AccountCourse[];
}

const box = (c: AccountCourse) =>
  `<a class="courseBox " href="/courses/${c.id}"><h3 class="courseBox--shortname">${c.short}</h3><div class="courseBox--name">${c.name}</div><div class="courseBadgeContainer"></div><div class="courseBox--assignments"><div class="left">${c.assignments ?? 3} assignments</div></div></a>`;
const terms = (ts: AccountTerm[]) =>
  ts.map((t) => `<h3 class="courseList--term">${t.term}</h3><div class="courseList--coursesForTerm">${t.courses.map(box).join("")}</div>`).join("");

export function accountPage(opts: { staff?: AccountTerm[]; student?: AccountTerm[]; older?: AccountTerm[] }): string {
  return page(
    `<h1 class="pageHeading">Course Dashboard</h1><div id="account-show">` +
      (opts.staff ? `<h2 class="pageHeading">Instructor Courses</h2><div class="courseList">${terms(opts.staff)}<button class="courseBox courseBox-new js-createNewCourse">Create</button></div><hr/>` : "") +
      (opts.student
        ? `<h2 class="pageHeading">Student Courses</h2><div class="courseList">${terms(opts.student)}<button class="courseBox courseBox-new js-enrollInCourse">Add</button>` +
          (opts.older ? `<button class="js-viewInactive">See older courses</button><div class="courseList--inactiveCourses">${terms(opts.older)}</div>` : "") +
          `</div>`
        : "") +
      `</div>`
  );
}

export interface StaffAssignmentSpec {
  id: string;
  title: string;
  release?: string;
  due?: string;
  hard?: string | null;
  points?: string;
  timeLimit?: number | null;
  published?: boolean;
  active?: number;
}

export function staffAssignmentsPage(specs: StaffAssignmentSpec[], tz = "America/New_York"): string {
  return page(
    reactDiv("AssignmentsTable", {
      table_data: [
        { type: "section", id: "sec", title: "Section" },
        ...specs.map((a) => ({
          className: "x",
          type: "assignment",
          id: `assignment_${a.id}`,
          title: a.title,
          url: `/courses/1/assignments/${a.id}`,
          total_points: a.points ?? "10.0",
          submission_window: {
            release_date: a.release ?? "2026-09-01T09:00",
            due_date: a.due ?? "2026-10-01T23:59",
            hard_due_date: a.hard ?? null,
            time_limit: a.timeLimit ?? null,
          },
          is_published: a.published ?? true,
          num_active_submissions: a.active ?? 4,
          grading_progress: 100,
        })),
      ],
      timezone: { abbr: "EDT", zone: "Eastern Time (US & Canada)", identifier: tz },
      include_points: true,
      has_any_assignments: true,
    })
  );
}

export interface RosterSpec {
  id: string;
  name: string;
  email: string;
  role: "0" | "1" | "2" | "3";
  subs?: number;
  sid?: string;
  noUserId?: boolean;
}

export function rosterPage(rows: RosterSpec[]): string {
  const trs = rows
    .map((r) => {
      const [first, ...rest] = r.name.split(" ");
      const cm = esc(JSON.stringify({ full_name: r.name, first_name: first, last_name: rest.join(" "), sid: r.sid ?? "", data: {} }));
      return `<tr class="rosterRow"><td><button class="js-rosterName" data-url="${r.noUserId ? "" : `/courses/1/gradebook.json?user_id=${r.id}`}">${r.name}</button><button class="rosterCell--editIcon" data-id="9${r.id}" data-cm="${cm}" data-email="${r.email}" data-role="${r.role}" data-sections=""></button></td><td>${r.email}</td><td>role</td><td>${r.subs ?? 0}</td><td>lms</td><td>edit</td><td>remove</td></tr>`;
    })
    .join("");
  return page(
    `<table class="table js-rosterTable"><thead><tr><th>First &amp; Last Name</th><th>Email</th><th>Role</th><th>Submissions</th><th>LMS</th><th>Edit</th><th>Remove</th></tr></thead><tbody>${trs}</tbody></table>`
  );
}

export interface ReviewRowSpec {
  sid: string;
  name: string;
  email: string;
  score?: number;
  graded?: boolean;
  viewed?: boolean;
  at?: string;
}

export function reviewGradesPage(rows: ReviewRowSpec[]): string {
  const trs = rows
    .map(
      (r) =>
        `<tr><td class="table--primaryLink"><a href="/courses/1/assignments/5/submissions/${r.sid}">${r.name}</a></td><td class="table--primaryLink"><a href="/courses/1/assignments/5/submissions/${r.sid}">${r.email}</a></td><td></td><td class="u-centeredText" data-sort="${r.score ?? ""}">${r.score ?? ""}</td><td class="u-centeredText statusIcon-${r.graded ? "active" : "inactive"}" data-sort="${r.graded ? 1 : 0}"></td><td class="u-centeredText statusIcon-${r.viewed ? "active" : "inactive"}" data-sort="${r.viewed ? 1 : 0}"></td><td class="u-centeredText" data-sort="1"></td><td data-sort="${r.at ?? "2026-09-01 13:47:03 -0400"}">x</td></tr>`
    )
    .join("");
  return page(`<table class="table"><thead><tr><th>Last, First Name</th><th>Email</th></tr></thead><tbody>${trs}</tbody></table>`);
}

export interface ExtensionSpec {
  userId: string;
  name: string;
  due?: string;
  release?: string;
  hard?: string;
}

export function extensionsPage(
  existing: ExtensionSpec[],
  students: Array<{ id: number; email: string; name: string }>,
  tz = "America/New_York"
): string {
  const trs = existing
    .map((e) => {
      const settings: Record<string, unknown> = { visible: true };
      if (e.release) settings.release_date = { type: "absolute", value: e.release };
      if (e.due) settings.due_date = { type: "absolute", value: e.due };
      if (e.hard) settings.hard_due_date = { type: "absolute", value: e.hard };
      return `<tr><td>${reactDiv("EditExtension", {
        override: { user_id: Number(e.userId), settings },
        timezone: { identifier: tz },
        deletePath: `/courses/1/assignments/5/extensions/${e.userId}`,
        studentName: e.name,
      })}</td></tr>`;
    })
    .join("");
  return page(
    `<table class="table js-overridesTable"><tbody>${trs}</tbody></table>` +
      reactDiv("AddExtension", {
        hideEmailAddresses: false,
        overrides: {},
        path: "/courses/1/assignments/5/extensions",
        students,
        timezone: { abbr: "EDT", zone: "Eastern", identifier: tz },
        assignment: { type: "assignment", release_date: "2026-09-01T09:00", due_date: "2026-10-01T23:59", hard_due_date: null, visible: true },
      })
  );
}

export function editAssignmentPage(): string {
  return `<html><body><form action="/courses/1/assignments/5" method="post"><input type="hidden" name="authenticity_token" value="EDIT-TOKEN-1" /></form></body></html>`;
}

export function gradersPage(names: string[]): string {
  const trs = names.map((n, i) => `<tr><td>Q${i}</td><td>${i}</td><td>${n}</td></tr>`).join("");
  return page(`<table><tbody>${trs}</tbody></table>`);
}

/** Submission JSON in the shape recorded live for a student's own PDF submission. */
export function submissionJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    assignment: { id: 5, title: "HW", total_points: "10.0", template_url: "https://bucket.s3.amazonaws.com/tpl.pdf?sig=T", timezone: { identifier: "America/New_York" } },
    assignment_submission: { id: 77, status: "processed", score: "8.5", lateness_in_words: null, export_allowed: true, active: true },
    current_user: { id: 1, is_instructor: false, is_admin: false },
    grades_visible: true,
    image_attachments: [],
    paths: { graded_pdf_path: "/courses/1/assignments/5/submissions/77.pdf", original_file_path: "/x" },
    pdf_attachment: { id: 9, page_count: 2, url: "https://bucket.s3.amazonaws.com/orig.pdf?sig=S", filename: "scan.pdf", status_string: "ok" },
    questions: [
      { id: 1, title: "Q one", numbered_title: "1: Q one", index: 1, weight: "4.0" },
      { id: 2, title: "Q two", numbered_title: "2: Q two", index: 2, weight: "6.0" },
    ],
    question_submissions: [
      { question_id: 1, score: "4.0", active: true, evaluations: [{ comment: "Nice" }] },
      { question_id: 2, score: "4.5", active: true, evaluations: [] },
    ],
    rubric_items: [
      { id: 1, question_id: 1, description: "Correct", weight: "4.0", present: true },
      { id: 2, question_id: 2, description: "Missing step", weight: "-1.5", present: true },
      { id: 3, question_id: 2, description: "Perfect", weight: "0", present: false },
    ],
    regrade_requests: [],
    text_files: [],
    ...over,
  });
}

export const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%fake pdf body for tests\n");
