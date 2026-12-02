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
