# Settings

For anyone who needs the exact environment variables and saved files.

Most people set nothing. The server needs a saved login and that is all.

## Environment variables

| Name | What it does |
|------|--------------|
| `GRADESCOPE_EMAIL`, `GRADESCOPE_PASSWORD` | Override the saved login. Set both in your AI app's `env` block or your shell. Signing out does not clear them. |
| `GRADESCOPE_MCP_CONFIG_DIR` | Moves the folder that holds the saved files below. The tests use it. |
| `GRADESCOPE_MCP_IDLE_SECONDS` | Seconds without a request before a server forgets its session and cache. Default 600. |

Set a variable in your AI app's `env` block for the server, or in your shell for a command. The server does not read a `.env` file.

**Why:** an AI app starts the server in a folder you did not pick, such as the project open in Claude Code. Until 1.2.0 the server loaded any `.env` in that folder, so a `GRADESCOPE_MCP_CONFIG_DIR` or `GRADESCOPE_PASSWORD` meant for another project changed which login it used (2026-12-02).

## Saved files

The config folder is `~/.config/gradescope-mcp` on Mac and Linux (`$XDG_CONFIG_HOME/gradescope-mcp` when that is set) and `%APPDATA%\gradescope-mcp` on Windows. The folder is mode 0700 and each file 0600.

| File | Holds |
|------|-------|
| `credentials.json` | Your email, password, and the Gradescope session cookies. |
| `.auth.lock` | A lock so two servers never sign in at once. |
| `auth-cooldown.json` | The time automatic sign-in resumes after Gradescope rejected a saved password. |
| `credentials.json.bak` | An older login that `fresh-user --restore` kept because a newer one was saved meanwhile. |

`fresh-user` keeps what it sets aside in the folder `gradescope-mcp-fresh-user`, next to the config folder and mode 0700, until `--restore` puts it back ([fresh-user](cli.md#fresh-user)).

Downloads keep their own state in `.gradescope-sync.json` inside the download folder. See [Downloads](../internals/downloads.md).
