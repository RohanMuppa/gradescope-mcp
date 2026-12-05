# Download internals

For anyone changing `download_course_content`: how it works and why. The code is in `src/download/`, driven by `src/mcp/tools/download.ts`.

## What it saves

`<folder>/<Term>/<Course>/<Assignment>/` holds, per assignment:

```
Assignment.pdf         the blank PDF, when the instructor shares it
My submission.pdf      your upload (programming files go in "My submission/", not unzipped)
Graded copy.pdf        with the grader's marks, once grades are released
Score and rubric.md    score, points per question, rubric items, comments
Autograder output.md   programming assignments
```

The default folder is `~/Downloads/Gradescope`. The run writes the state file `.gradescope-sync.json`. With `writeSummary` enabled it also writes `Gradescope download summary.md` and a JSON report.

## Where the folder may be

`resolveRoot` in `src/download/files.ts` refuses the home folder itself, the drive root, any hidden folder inside the home folder, and system folders outside it. The folder must be an absolute path.

## Re-running is safe

State lives in `.gradescope-sync.json` (0600), keyed by Gradescope ids, never by names, so a renamed assignment keeps its folder. For each file the server wrote it stores the size and modified time. That is how it tells a file you edited from one it can refresh.

- A file already saved is skipped.
- A file you edited or created is never overwritten. With `existing: "keep_both"`, a changed graded copy or score note is saved as `Graded copy (1).pdf`.
- An untouched file the server wrote may be refreshed when Gradescope's copy changed.
- An item waiting on grades is retried on the next run.
- One failing item never stops the run. Only a lost sign-in does.

A fully saved course costs two requests to re-check.

## Limits

The limits ([defaults](../reference/tools.md#download_course_content)) end the run cleanly, and the next run continues from the state file. Requests go out one at a time, about one per second.

## What it never does

- **It never opens a row that has only a Submit button.** Opening an unsubmitted timed quiz can start its clock. The downloader can fetch a handout directly from the row’s `data-template-url` without visiting the assignment page. **Why:** the course listing exposed a working handout link for an unsubmitted assignment on 2026-12-02.
- **It never sends your cookies to storage links.** Files behind signed links are fetched without Gradescope cookies, and only `https` links on `gradescope.com`, `amazonaws.com` and `cloudfront.net` are accepted (`assertSignedUrl`).
- **It never trusts a PDF by its name.** Every PDF is checked to start with `%PDF`.
- **It skips staff courses** unless `includeStaffCourses` is `true`. For those it saves only the assignment list.

## Known gaps

Image-only submissions are not saved yet. Online (typed) assignments have no PDF, so only the score note is saved. The graded copy comes from `GET .../submissions/:sid.pdf`, which answers 200 `application/pdf` directly (verified live: one course saved 102 files, 76 PDFs, all valid, with no problems).
