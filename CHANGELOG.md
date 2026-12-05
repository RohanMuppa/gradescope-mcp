# Changelog

What changed in each published version, newest first. Every change that ships to users adds a line under its version here ([how](docs/internals/releasing.md)). Write the line for someone who uses the server: say what they will notice, not what the code does.

## 1.2.4 (2026-12-04)

2026-12-05 · main · download fix `a326b9c` · npm publish pending at push. GitHub branch cleanup archives the legacy implementation at `archive/v1.0-gradescope-mcp`.

- fix: repeat downloads pick up shared handouts for unsubmitted assignments without opening their pages. Results identify unsubmitted assignments, and chats can skip saving report files.

## 1.2.3 (2026-12-03)

- docs: a shorter README intro and setup paragraph.

## 1.2.2 (2026-12-03)

- docs: the README opens with badges, a byline and example questions. "Set it up yourself" gives one command per step and says up front that a school login needs a Gradescope password.

## 1.2.1 (2026-12-02)

- docs: a shorter, simpler README. The install steps for an AI agent live only in `LLMs.md`; `llms.txt` is gone.

## 1.2.0 (2026-12-02)

- feat: `gradescope-mcp fresh-user`, for maintainers, sets aside the server's entry in each AI app and the saved login so the install can be tried as a brand-new user, and `--restore` puts everything back. It never signs out of Gradescope, and it runs only for a person at a terminal who types the confirming word. See [fresh-user](docs/reference/cli.md#fresh-user).
- fix: when you are not signed in, the AI now asks you to run `npx -y gradescope-mcp@latest login` in a terminal, so your password stays out of the chat. It asks for the password in the chat only when you have no terminal.
- fix: the server no longer reads a `.env` file from the folder your AI app starts it in. A `.env` in an open project could change which Gradescope login it used. Set `GRADESCOPE_EMAIL` and `GRADESCOPE_PASSWORD` in your app's `env` block instead ([settings](docs/reference/settings.md)).
- docs: each fact has one home, each page says who it is for, and `llms.txt` is a short index that sends installers to `LLMs.md`. The `clear_cache` reference now says what is cached: courses for an hour, assignment lists and their scores for 30 minutes.

## 1.1.0 (2026-12-02)

- feat: setting it up is now one prompt. Paste "Set up Gradescope for me. Follow https://raw.githubusercontent.com/RohanMuppa/gradescope-mcp/main/LLMs.md" into an AI app that can run commands. It asks for your Gradescope email, connects the server to your apps, and gives you one command to type your password into. Your password never goes in the chat.
- feat: `gradescope-mcp setup` adds the server to Claude Desktop, Claude Code, Cursor and Codex in one go. It is safe to run twice and never replaces a `gradescope` entry that runs something else unless you add `--replace`. `--json` prints the result for an AI to read.
- feat: `gradescope-mcp doctor` checks Node, your saved sign-in, and one real request to Gradescope, and says how to fix what failed. `--json` prints the result for an AI to read.
- feat: `gradescope-mcp login --email you@school.edu` now asks only for the password.
- docs: the README is short, and the details moved to `docs/`. Added `LLMs.md` (install steps for an AI), `llms.txt`, and `AGENTS.md`.

## 1.0.0 (2026-12-02)

First release on npm.

- Sign in once with your Gradescope email and password, from the terminal (`gradescope-mcp login`) or in the chat (`gradescope_login`). The login is saved on your computer, and renewed by itself when Gradescope ends the session. Several AI apps share it.
- Read your courses, assignments, scores, submissions, rubrics, comments and autograder results: `list_courses`, `list_assignments`, `get_grades`, `list_submissions`, `get_assignment_submission`. A score that is not released reads "not released", never 0.
- Save your graded work to a folder with `download_course_content`: blank PDFs, your submissions, graded copies, score notes, and autograder output. Running it again fetches only what is new and never overwrites a file you edited.
- Instructors and TAs can read rosters and extensions and change them: `get_course_members`, `get_graders` (experimental), `get_extensions`, `update_extension`, `update_assignment_dates`.
- Students can submit files with `upload_submission`.
- The three tools that change data (`upload_submission`, `update_extension`, `update_assignment_dates`) do nothing until you confirm, and show a preview first. They have only been tested against a fake Gradescope, not the real site.
- Parts are ported from [nyuoss/gradescope-api](https://github.com/nyuoss/gradescope-api) (MIT). See [NOTICE](NOTICE).
