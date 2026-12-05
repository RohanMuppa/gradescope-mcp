# Tools

For anyone who needs the exact arguments and answers of each tool.

Every MCP tool the server registers, in the order an AI app lists them. Arguments marked * are required. Dates are local time in the course's timezone as `YYYY-MM-DDTHH:MM`, or with a `Z` or `+HH:MM` offset for an exact instant.

**Write tools** (`upload_submission`, `update_extension`, `update_assignment_dates`) change real data. They do nothing unless `confirm` is `true`. Without it they return a preview of exactly what would change, and the AI is told to show it to you and ask first. They have only run against a fake Gradescope, never the real site.

**Staff tools** answer `NOT_AUTHORIZED` in a course where you are a student. That is a permission message, not a sign-in problem, and the server does not sign in again because of it.

## gradescope_login

Signs in and saves the login. Arguments: `email`*, `password`*. A wrong password returns `INVALID_CREDENTIALS`. Used when the AI app has no terminal. Otherwise use `gradescope-mcp login` ([commands](cli.md)).

## gradescope_auth_status

Says whether you are signed in, which email is saved (never the password), where it is stored, and whether the Gradescope session is live now (`sessionLive`: `true`, `false` for expired but renews on the next request, or `null` for could not check). No arguments.

## gradescope_logout

Ends the session on gradescope.com, deletes the saved login, and clears cached data. Only for when you ask to sign out. No arguments.

## list_courses

Courses grouped by term, with your role (student or staff) and whether the course is active or in the older-courses list. Use it first to turn a course name into a `courseId`. Arguments: `term` (such as `"Fall 2026"`, or `"current"` for the newest term with an active course), `role` (`all`, `student`, `staff`; default `all`), `includeInactive` (default `true`).

## list_assignments

The assignments of one course, for a student or staff course, saying which it found. Argument: `courseId`*.

- Student view: name, `assignmentId`, `submissionId`, release, due and late-due dates, status, score. A row with `canSubmit: true` is not submitted yet and is never opened.
- Staff view: name, dates (local time plus the course timezone), points, published, time limit.

## get_grades

Scores across your student courses. A score not yet released reads "not released" and a missed assignment "no submission", never 0. Staff courses are skipped. Arguments: `courseIds`, `term` (default `"current"`), `allCourses` (every term, one request per course, can take minutes).

## list_submissions

A student gets their own submission (status, score, submission id). Staff get every student's submission with name, email, score, and graded and viewed flags. Arguments: `courseId`*, `assignmentId`*.

## get_assignment_submission

One submission: uploaded file names, score per question, rubric items, comments, autograder results, and whether a graded copy PDF exists. Arguments: `courseId`*, `assignmentId`*, and for staff `submissionId` or `studentEmail`. A student with no submission gets nothing opened. Use `download_course_content` to save the files.

## upload_submission

**Write.** Submits files to a file-upload or programming assignment as the signed-in student. It cannot be undone and may count as a late or final submission. Arguments: `courseId`*, `assignmentId`*, `files`* (absolute local paths, 100 MB total), `leaderboardName`, `confirm`. Do not use it on timed quizzes unless you ask.

## download_course_content

Run the same download for your first pull and for updates. It skips files already saved and checks for newly available work. It can save a shared handout for an unsubmitted assignment while leaving the assignment page closed. The `unsubmitted` result names those assignments and reports whether a handout was saved, already present, unavailable from the course listing, or excluded from the request.

- Set `writeSummary: false` for results in chat without Markdown or JSON run reports. The default is `true` for existing callers.

- Choose courses with `courseIds`, `term`, or `allCourses`.
- Other arguments: `includeStaffCourses`, `include`, `downloadPath` (default `~/Downloads/Gradescope`), `existing` (`skip` or `keep_both`), `dryRun`.
- Limits that end the run cleanly: `maxFiles` (default 500), `maxMinutes` (default 8), `maxTotalMB` (default 2048). A single file is capped at 512 MB.

Layout, limits and re-run rules: [Downloads](../internals/downloads.md).

## get_course_members

**Staff.** Everyone in a course you teach or TA: name, email, role, student id, user id, submission count. The roster holds personal data, so the AI shows only what you asked for. Argument: `courseId`*.

## get_graders

**Staff, experimental.** Names of the graders of one question, read from the question's submissions page by cell position, like the library it came from. It could not be confirmed on the live site, so check its output. Arguments: `courseId`*, `questionId`*.

## get_extensions

**Staff.** Extensions already granted on an assignment, plus the assignment's own dates and timezone. Arguments: `courseId`*, `assignmentId`*.

## update_extension

**Write, staff.** Sets one student's extension on an assignment. It replaces that student's current extension, and the student sees it at once. The order must be release, then due, then late due. Arguments: `courseId`*, `assignmentId`*, `userId` or `studentEmail`, at least one of `releaseDate`, `dueDate`, `lateDueDate`, and `confirm`.

## update_assignment_dates

**Write, staff.** Changes the release, due, or late-due date for the whole class. A date you leave out keeps its current value. Set `lateDueDate` to `"none"` to turn late submissions off. Arguments: `courseId`*, `assignmentId`*, `releaseDate`, `dueDate`, `lateDueDate`, `confirm`.

## clear_cache

Drops all cached Gradescope data. The course list is cached for 1 hour. Each course's assignment list is cached for 30 minutes, and `get_grades` reads scores from it, so a new score can take up to 30 minutes to appear without `clear_cache`. No arguments.
