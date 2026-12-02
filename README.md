# Gradescope MCP

Lets your AI assistant (Claude and others) read your Gradescope courses, assignments and grades.

## Setup (2 steps)

### 1. Add it to your AI app

**Claude Desktop.** Open Settings, then Developer, then Edit Config, and add:

```json
{
  "mcpServers": {
    "gradescope": {
      "command": "npx",
      "args": ["-y", "gradescope-mcp"]
    }
  }
}
```

**Claude Code.** Run:

```
claude mcp add gradescope -- npx -y gradescope-mcp
```

> This package isn't on npm yet. Until it is, build it (see below) and use `node /path/to/build/index.js` in place of `npx -y gradescope-mcp`.

### 2. Sign in

Either of these works. You only do it once.

- **Ask your assistant.** Say: *"Sign me in to Gradescope."* It will ask for your email and password.
- **Or use the terminal.** Run `npx gradescope-mcp login`. Your password is hidden as you type.

## What it can do

Ask in plain words, for example *"What's due this week?"*, *"Save everything from this term to my computer"* or *"What did I get on each homework in CS 101?"*.

| Tool | What it does | Who |
|---|---|---|
| `list_courses` | Courses grouped by term, with role (student or staff) and active or older | everyone |
| `list_assignments` | Assignments with ids, dates, status and score (staff: dates in the course timezone, points, time limit) | everyone |
| `get_grades` | Scores across courses. Unreleased scores read "not released", never 0 | students |
| `list_submissions` | Your submission (students) or every student's submission (staff) | both |
| `get_assignment_submission` | One submission: file names, score per question, rubric, comments, autograder, graded copy available | both |
| `download_course_content` | Saves assignment PDFs, your submissions, graded copies, score notes and autograder output to a folder | students |
| `upload_submission` | Uploads files to an assignment (**write**) | students |
| `get_course_members` | Roster with roles | staff |
| `get_extensions`, `update_extension` | Read and change a student's extension (**write**) | staff |
| `update_assignment_dates` | Change release, due and late-due dates (**write**) | staff |
| `get_graders` | Graders of a question (**experimental**, see below) | staff |
| `gradescope_login`, `gradescope_auth_status`, `gradescope_logout`, `clear_cache` | Sign in, check, sign out, drop cached data | everyone |

Staff tools in a student course answer `NOT_AUTHORIZED`. That is a permission message, not a sign-in problem, and the server does not sign in again because of it.

### Safe by default

- The three **write** tools (`upload_submission`, `update_extension`, `update_assignment_dates`) do nothing unless `confirm` is `true`. Without it you get a preview of exactly what would change, and the assistant is told to show you that and ask first. `update_assignment_dates` keeps any date you leave out; it never blanks it.
- An assignment row that only has a Submit button (not submitted yet) is never opened, because opening an unsubmitted timed quiz can start its clock.
- Requests go out one at a time, about one per second, and back off when Gradescope says to slow down. Files from storage links are fetched without your Gradescope cookies, and every PDF is checked to really be a PDF.

### Saving your courses

`download_course_content` takes `courseIds`, `term` (for example `"Fall 2026"` or `"current"`) or `allCourses`. It saves to `~/Downloads/Gradescope/<Term>/<Course>/<Assignment>/` unless you choose another folder:

```
Assignment.pdf         the blank PDF, when your instructor shares it
My submission.pdf      your upload (programming files go in "My submission/", not unzipped)
Graded copy.pdf        with the grader's marks, once grades are released
Score and rubric.md    score, points per question, rubric items, comments
Autograder output.md   programming assignments
```

- `dryRun` shows the plan and creates nothing. A summary (`Gradescope download summary.md`) and a state file are written in the folder.
- Running it again is safe. Files already saved are skipped, a file you edited or created is never overwritten (with `existing: "keep_both"` a changed graded copy is saved as `Graded copy (1).pdf`), and items waiting on grades are retried next time.
- Courses where you are an instructor or TA are skipped unless you pass `includeStaffCourses: true`. For those only the assignment list is saved.
- One failing item never stops the run. A lost sign-in, or the limits `maxFiles`, `maxMinutes` and `maxTotalMB`, end it cleanly and the next run continues.

### Known limits

- `get_graders` reads the question's submissions page by position, like the library it came from, and could not be confirmed against the live site. Check its output.
- The three write tools, `upload_submission` and the extension and date writes, are tested against a fake Gradescope only. They were never run against the real site.
- Image-only submissions are not saved yet. Online (typed) assignments have no PDF, so only the score note is saved for them.
- Parts of this server are ported from [nyuoss/gradescope-api](https://github.com/nyuoss/gradescope-api) (MIT). See `NOTICE`.

## Use your school login (SSO)?

If you normally click **Log in with your school**, you don't have a Gradescope password yet. Set one first:

1. Go to https://www.gradescope.com/reset_password.
2. Enter your school email and open the link Gradescope emails you.
3. Choose a password, then sign in here with your school email and that password.

Your school login keeps working on gradescope.com as before.

## Where is my password stored? How do I sign out?

Your email and password are saved in a private file on your computer only, readable only by you:

- Mac and Linux: `~/.config/gradescope-mcp/credentials.json`
- Windows: `%APPDATA%\gradescope-mcp\credentials.json`

They are sent to gradescope.com and nowhere else.

To sign out, say *"Sign me out of Gradescope"* or run `npx gradescope-mcp logout`. That signs you out on gradescope.com and deletes the saved file. If you set `GRADESCOPE_EMAIL`/`GRADESCOPE_PASSWORD` in your app config, remove those too. To check who is signed in, run `npx gradescope-mcp status`.

## Several AI apps at once

Each AI app window starts its own small server (about 75 MB). They share one saved login and take turns when the session needs renewing, so they never sign in on top of each other. Signing out in one is noticed by the others on their next request. A server exits by itself when its app closes, and forgets the session and cached data after 10 minutes without use (`GRADESCOPE_MCP_IDLE_SECONDS` changes that).

## Troubleshooting

- **"Gradescope did not accept that email and password."** Re-type both. SSO users, see the section above.
- **"Could not reach Gradescope."** Check your internet connection and try again.
- **Assistant says you're not signed in.** Ask it to sign you in, or run `npx gradescope-mcp login`.
- **Changed your Gradescope password?** Sign in again and the saved one is replaced. Until then, automatic sign-in pauses for a minute after Gradescope rejects the old one.
- **"Another Gradescope sign-in is still running."** Wait a few seconds and try again. `npx gradescope-mcp logout` exits with code 2 in this case and deletes nothing.

## For developers

```
npm install
npm run build
npm run test:run
```

- `npx gradescope-mcp` with no arguments runs the MCP server on stdio. Logs go to stderr.
- Scripted sign-in: `echo "$PW" | gradescope-mcp login --email you@school.edu --password-stdin`.
- `GRADESCOPE_EMAIL` and `GRADESCOPE_PASSWORD` override the saved file. Set them in your MCP client's `env` block.
- `GRADESCOPE_MCP_CONFIG_DIR` moves the config directory (used by tests).
- Later tools make requests with `gradescopeFetch(path)` in `src/gradescope/client.ts`. It sends the saved cookies with no check first, logs in again once if Gradescope redirects to the login page, and throws `AUTH_REQUIRED` when nobody is signed in.
