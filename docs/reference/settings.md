# Settings

Most people set nothing. The server needs a saved login and that is all.

## Environment variables

| Name | What it does |
|------|--------------|
| `GRADESCOPE_EMAIL`, `GRADESCOPE_PASSWORD` | Override the saved login. Set both in your AI app's `env` block or your shell. Signing out does not clear them. |
| `GRADESCOPE_MCP_CONFIG_DIR` | Moves the folder that holds the saved files below. The tests use it. |
| `GRADESCOPE_MCP_IDLE_SECONDS` | Seconds without a request before a server forgets its session and cache. Default 600. |

## Saved files

The config folder is `~/.config/gradescope-mcp` on Mac and Linux (`$XDG_CONFIG_HOME/gradescope-mcp` when that is set) and `%APPDATA%\gradescope-mcp` on Windows. The folder is mode 0700 and each file 0600.

| File | Holds |
|------|-------|
| `credentials.json` | Your email, password, and the Gradescope session cookies. |
| `.auth.lock` | A lock so two servers never sign in at once. |
| `auth-cooldown.json` | The time automatic sign-in resumes after Gradescope rejected a saved password. |

Downloads keep their own state in `.gradescope-sync.json` inside the download folder. See [Downloads](../internals/downloads.md).
