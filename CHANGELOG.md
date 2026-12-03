# Changelog

What changed in each published version, newest first. Every change that ships to users adds a line under its version here ([how](docs/internals/releasing.md)). Write the line for someone who uses the server: say what they will notice, not what the code does.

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
