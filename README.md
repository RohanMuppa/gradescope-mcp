# Gradescope MCP

[![npm version](https://img.shields.io/npm/v/gradescope-mcp.svg)](https://www.npmjs.com/package/gradescope-mcp)
[![License: MIT](https://img.shields.io/github/license/RohanMuppa/gradescope-mcp.svg)](LICENSE)

For students, instructors and TAs who use Gradescope and an AI app.

It lets your AI see your Gradescope classes. It works with Claude Desktop, Claude Code, Codex, Cursor, and any other app that supports [MCP](https://modelcontextprotocol.io). It changes something only after you say yes.

By [Rohan Muppa](https://github.com/RohanMuppa).

## Set it up

Paste this into your AI app:

```
Set up Gradescope for me. Follow https://raw.githubusercontent.com/RohanMuppa/gradescope-mcp/main/LLMs.md
```

Your AI asks for your email, then gives you one command to type your password into. Restart your AI app when it's done.

This needs an app that can run commands, like Claude Code, Codex or Cursor. Otherwise, set it up yourself.

## Set it up yourself

1. Install [Node.js](https://nodejs.org/) 22 or newer.
2. Run `npx -y gradescope-mcp@latest setup`.
3. Run `npx -y gradescope-mcp@latest login` and type your email and password.
4. Restart your AI app.

Another app? Add the command `npx -y gradescope-mcp@latest` to its MCP settings. On Windows, use `cmd /c npx -y gradescope-mcp@latest`.

Use "Log in with your school"? [Set a Gradescope password first](docs/sign-in.md#if-you-use-log-in-with-your-school).

## Things to ask

- "What's due this week?"
- "What did I get on each homework in CS 101?"
- "Why did I lose points on question 3?"
- "Save all my graded work to my computer."
- "Upload `hw3.pdf` to Homework 3."
- "Give Sam a 2-day extension on Homework 4." (instructors and TAs)

## Tools

- Sign in: `gradescope_login`, `gradescope_auth_status`, `gradescope_logout`
- Courses and grades: `list_courses`, `list_assignments`, `get_grades`
- Submissions: `list_submissions`, `get_assignment_submission`, `upload_submission`
- Download: `download_course_content`
- Instructors and TAs: `get_course_members`, `get_graders`, `get_extensions`, `update_extension`, `update_assignment_dates`
- Other: `clear_cache`

Details for each tool: [docs/reference/tools.md](docs/reference/tools.md).

## Help

- [Signing in](docs/sign-in.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Commands](docs/reference/cli.md) and [settings](docs/reference/settings.md)
- [What changed](CHANGELOG.md)
- Changing the code? Read [AGENTS.md](AGENTS.md).
