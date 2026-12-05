/**
 * Gradescope domain types shared by the parsers, the API layer and the tools.
 */

export type CourseRole = "student" | "staff";

export interface Course {
  courseId: string;
  shortName: string;
  name: string;
  term: string;
  /** "staff" covers instructor, TA and reader accounts: Gradescope lists them under "Instructor Courses". */
  role: CourseRole;
  /** false when the course sits behind "See older courses". */
  active: boolean;
  assignmentCount?: number;
}

export type StudentStatus = "graded" | "submitted" | "no_submission" | "unknown";

/** One row of the student assignment table on /courses/:id. */
// Download-only metadata. Signed URLs must stay out of serialized tool responses.
export const listedHandout = Symbol("listedHandout");

export interface StudentAssignment {
  [listedHandout]?: string;
  /** null for a plain-text row (closed assignment) that carries no link and no button. */
  assignmentId: string | null;
  name: string;
  /** null for rows with a Submit button or plain text. Those rows are never opened. */
  submissionId: string | null;
  status: StudentStatus;
  /** The status text exactly as Gradescope shows it, e.g. "No Submission" or "1 Hour, 36 Minutes Late". */
  statusText: string;
  score?: number;
  maxScore?: number;
  releaseDate?: string;
  dueDate?: string;
  lateDueDate?: string;
  /** The row has a Submit button: not submitted yet and still open. */
  canSubmit: boolean;
  late: boolean;
}

/** One assignment from the staff AssignmentsTable JSON. */
export interface StaffAssignment {
  assignmentId: string;
  name: string;
  /** Local times without a zone, as Gradescope stores them. Read them in `timezone`. */
  releaseDate?: string;
  dueDate?: string;
  lateDueDate?: string;
  timezone?: string;
  totalPoints?: number;
  isPublished?: boolean;
  /** Minutes. A value here marks a timed assignment. */
  timeLimitMinutes?: number;
  activeSubmissions?: number;
  gradingProgress?: number;
}

export interface Member {
  userId?: string;
  fullName: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role: "Student" | "Instructor" | "TA" | "Reader" | "Unknown";
  studentId?: string;
  submissions?: number;
  sections?: string;
}

export interface StaffSubmissionRow {
  submissionId: string;
  name: string;
  email?: string;
  score?: number;
  graded: boolean;
  viewed: boolean;
  submittedAt?: string;
}

export interface ExtensionEntry {
  userId: string;
  name?: string;
  releaseDate?: string;
  dueDate?: string;
  lateDueDate?: string;
  timezone?: string;
}

export interface ExtensionsPage {
  extensions: ExtensionEntry[];
  /** The assignment's own dates, for context. */
  assignmentDates?: { releaseDate?: string; dueDate?: string; lateDueDate?: string };
  timezone?: string;
  students: Array<{ userId: string; name?: string; email?: string }>;
  csrfToken?: string;
}

export interface RubricItem {
  description: string;
  points: number;
  applied: boolean;
}

export interface QuestionResult {
  title: string;
  score?: number;
  maxScore?: number;
  rubric: RubricItem[];
  comments: string[];
}

export interface SubmissionFile {
  name: string;
  url: string;
}

/** The parts of a submission JSON the tools use. Unreleased grades never appear as 0. */
export interface SubmissionDetail {
  submissionId: string;
  gradesVisible: boolean;
  score?: number;
  maxScore?: number;
  status?: string;
  late?: string;
  /** Original upload (PDF attachment), signed storage URL. */
  originalPdf?: { url: string; filename: string; pages: number };
  /** Source files of a programming submission, signed storage URLs. */
  textFiles: SubmissionFile[];
  imageUrls: string[];
  /** gradescope.com path of the graded copy PDF, when the instructor allows export. */
  gradedPdfPath?: string;
  templateUrl?: string;
  exportAllowed: boolean;
  questions: QuestionResult[];
  autograder?: AutograderResult;
  regradeRequests: number;
  isStaffView: boolean;
}

export interface AutograderResult {
  tests: Array<{ name: string; status?: string; score?: number; maxScore?: number; output?: string; hidden?: boolean }>;
  output?: string;
}
