# Gradescope MCP

[![npm version](https://img.shields.io/npm/v/gradescope-mcp.svg)](https://www.npmjs.com/package/gradescope-mcp)
[![License: MIT](https://img.shields.io/github/license/RohanMuppa/gradescope-mcp.svg)](LICENSE)
[![Node >= 22](https://img.shields.io/node/v/gradescope-mcp.svg)](package.json)

> **By [Rohan Muppa](https://github.com/RohanMuppa)**

For students, instructors and TAs who use Gradescope and an AI app.

It lets your AI see your Gradescope classes, so you can ask:

> "What's due this week?" · "What did I get on each homework in CS 101?" · "Save all my graded work to my computer"

Works with Claude Desktop, Claude Code, Codex, Cursor, and any other app that supports [MCP](https://modelcontextprotocol.io). It reads your courses. It changes something only when you say yes first.

## Set it up

Paste this into your AI app:

```
Set up Gradescope for me. Follow https://raw.githubusercontent.com/RohanMuppa/gradescope-mcp/main/LLMs.md
```

Your AI asks for your Gradescope email, connects itself, then gives you one command to type your password into. Your password never goes in the chat. When it's done, restart your AI app and ask "What's due this week?".

This needs an AI app that can run commands: Claude Code, Codex, Cursor, Windsurf, or Copilot. Using Claude Desktop alone or another app? Do it yourself below.

## Do it yourself

1. Install [Node.js](https://nodejs.org/) (the LTS version, 22 or newer).
2. In a terminal, run `npx -y gradescope-mcp@latest setup`. It adds Gradescope to each AI app it supports ([which apps](docs/reference/cli.md#setup)).
3. Run `npx -y gradescope-mcp@latest login`. It asks for your email, then your password (nothing shows as you type). Restart your AI app.

Another app? Add the command `npx -y gradescope-mcp@latest` to its MCP settings (on Windows, `cmd /c npx -y gradescope-mcp@latest`). Check it with `npx -y gradescope-mcp@latest doctor`.

**Do you click "Log in with your school"?** Then you have no Gradescope password yet. [Set one first](docs/sign-in.md#if-you-use-log-in-with-your-school).

## Things to ask

| About | Try |
|-------|-----|
| Due dates | "What's due in the next 48 hours?" · "Build me a study schedule for the week" |
| Grades | "Am I passing all my classes?" · "Which homework scores haven't been released?" |
| One assignment | "Why did I lose points on question 3?" · "Show the rubric for the midterm" |
| Saving your work | "Save everything from this term to my computer" · "What did my graded copies say?" |
| Submitting | "Upload `hw3.pdf` to Homework 3" (it shows you the file list and asks first) |
| Instructors and TAs | "Who is in my course?" · "Give Sam a 2-day extension on Homework 4" (it shows the change and asks first) |

If Gradescope hides something, the answer says "not released" or "no submission", never 0.

## Tools

Every tool the server registers. Arguments and results are in [docs/reference/tools.md](docs/reference/tools.md).

- **Sign in:** `gradescope_login`, `gradescope_auth_status`, `gradescope_logout`
- **Courses and grades:** `list_courses`, `list_assignments`, `get_grades`
- **Submissions:** `list_submissions`, `get_assignment_submission`, `upload_submission`
- **Download:** `download_course_content`
- **Instructors and TAs:** `get_course_members`, `get_graders`, `get_extensions`, `update_extension`, `update_assignment_dates`
- **Housekeeping:** `clear_cache`

## Privacy

Your password stays in a private file on your computer and goes only to gradescope.com. The AI never sees it when you sign in with `login`. [Where it is kept, and how to sign out](docs/sign-in.md#where-your-password-is-kept).

## More

- [Signing in](docs/sign-in.md): school logins, switching accounts, signing out.
- [Troubleshooting](docs/troubleshooting.md): what each message means.
- [Tools](docs/reference/tools.md), [commands](docs/reference/cli.md), [settings](docs/reference/settings.md): exact behavior.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- Changing the code? Read [AGENTS.md](AGENTS.md).

Parts of this server are ported from [nyuoss/gradescope-api](https://github.com/nyuoss/gradescope-api) (MIT). See [NOTICE](NOTICE). Gradescope is a trademark of Turnitin. This project is not affiliated with it.
