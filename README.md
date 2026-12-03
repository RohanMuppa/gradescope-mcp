# Gradescope MCP

[![npm version](https://img.shields.io/npm/v/gradescope-mcp)](https://www.npmjs.com/package/gradescope-mcp) [![downloads per month](https://img.shields.io/npm/dm/gradescope-mcp)](https://www.npmjs.com/package/gradescope-mcp) [![build](https://img.shields.io/github/actions/workflow/status/RohanMuppa/gradescope-mcp/ci.yml?branch=main&label=build)](https://github.com/RohanMuppa/gradescope-mcp/actions/workflows/ci.yml) [![license MIT](https://img.shields.io/github/license/RohanMuppa/gradescope-mcp)](LICENSE) [![node version](https://img.shields.io/node/v/gradescope-mcp)](https://nodejs.org/)

> **By [Rohan Muppa](https://github.com/RohanMuppa), ECE @ Purdue**

For students, instructors and TAs who use Gradescope and an AI app. It lets your AI see your Gradescope classes, so you can just ask:

> "What's due this week?" · "How did I do on Homework 2?" · "Show me the feedback on my midterm" · "Save my graded work to my computer"

Works with Claude Desktop, Claude Code, Codex, Cursor and any other app that supports [MCP](https://modelcontextprotocol.io). It reads your courses, and it changes something, like an upload or an extension, only after you say yes.

<p align="center"><img src="docs/images/architecture.svg" alt="Your AI app sends your question to the Gradescope MCP server on your computer. The server reads gradescope.com over HTTPS, with caching, rate limits and a saved session, and sends the answer back. You sign in once in a terminal, and your password stays in a private file on your computer." width="820"></p>

## Set it up

Paste this into your AI app:

```
Set up Gradescope for me. Follow https://raw.githubusercontent.com/RohanMuppa/gradescope-mcp/main/LLMs.md
```

Your AI asks for your email, then gives you one command to type your password into. Restart your AI app when it's done.

This needs an app that can run commands, like Claude Code, Codex or Cursor. Otherwise, [set it up yourself](#set-it-up-yourself).

## Set it up yourself

Before you start, you need two things:

- [Node.js](https://nodejs.org/) 22 or newer.
- A Gradescope password. If you sign in with "Log in with your school", you don't have one yet. [Set a Gradescope password](docs/sign-in.md#if-you-use-log-in-with-your-school) first.

Then set it up in three steps:

1. In a terminal, add Gradescope to your AI apps: Claude Desktop, Claude Code, Cursor and Codex, whichever you have.

   ```
   npx -y gradescope-mcp@latest setup
   ```

2. Sign in. The command asks for your Gradescope email and password. Nothing shows as you type the password, and that is normal.

   ```
   npx -y gradescope-mcp@latest login
   ```

3. Restart your AI app and ask "What's due this week?"

<details>
<summary>Using a different AI app?</summary>

Add this command to the app's MCP settings, then do steps 2 and 3:

```
npx -y gradescope-mcp@latest
```

On Windows, use this command instead:

```
cmd /c npx -y gradescope-mcp@latest
```

</details>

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
