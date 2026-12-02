# Install Gradescope MCP for someone

You are an AI agent, and a person has asked you to install `gradescope-mcp`. It lets their AI app read their Gradescope courses, assignments and grades. Follow this page top to bottom. You run steps 1, 2, 3 and 5. Only step 4 needs the person. If a step fails and you cannot fix it yourself, stop and tell them what failed.

Keep your messages to the person short and plain: one or two sentences, no jargon, no command output. Use the **Say** lines below nearly word for word. Fill the `<...>` parts. Do not narrate commands you run.

Not installing? To change this repository, read [AGENTS.md](AGENTS.md). For what each tool and command does, see [docs/reference/](docs/reference/tools.md).

## Step 1: check Node

Run `node --version`. If it prints v22 or newer, go on without saying anything.

If Node is missing or older, **Say:** "Gradescope needs Node.js, a free tool. Install the LTS version from https://nodejs.org/, then tell me and I'll continue." Then stop.

## Step 2: ask for their email

**Say:** "What email do you use to sign in to Gradescope? (If you normally click 'Log in with your school', first set a Gradescope password at https://www.gradescope.com/reset_password using your school email, and tell me when that's done.)"

Never ask for their password. They type it themselves in step 4.

## Step 3: connect their AI apps (you run this, and it asks nothing)

```bash
npx -y gradescope-mcp@latest setup --email <their email> --json
```

Allow a minute: the first run downloads the package. Keep `@latest`, or `npx` can run an old copy.

It registers the server in every AI app it finds: Claude Desktop and Cursor by editing their config files, Claude Code and Codex through their own CLIs. Running it again changes nothing that is already right. Stdout is one JSON object:

```json
{"state": "ready_for_sign_in", "apps": [{"app": "Claude Code", "outcome": "added"}], "restart": ["Claude Code"], "next": {"command": "npx -y gradescope-mcp@latest login --email you@school.edu", "needsHuman": true}}
```

| `state` | Exit | What to do |
|---------|------|------------|
| `ready_for_sign_in` | 0 | Go to step 4 |
| `signed_in` | 0 | A login is already saved. Skip to step 5 |
| `no_app` | 1 | No supported app found. Register the command `npx -y gradescope-mcp@latest` in the person's app yourself (on Windows `cmd /c npx -y gradescope-mcp@latest`), check that app's current docs for where, then go to step 4 with `npx -y gradescope-mcp@latest login --email <their email>` |

Each entry in `apps` has an `outcome`: `added`, `current`, `replaced`, `different_left` or `failed`.

- `different_left`: that app already has a `gradescope` entry that runs something else. It was left alone. Tell the person, and pass `--replace` only if they want it changed.
- `failed`: read its `message`, fix it if you can, and run setup again.

**Say:** "I connected Gradescope to <the apps in `apps`>."

## Step 4: sign in (the person runs this)

`next.command` is the person's command. Give them that exact string. It asks only for the password, which they must type themselves so it never appears in the chat.

It needs a terminal, so never run it in your own background shell. Hand it over like this:

- **Run it where the person can type.** That is a visible terminal they control: a terminal panel your app shows, or one they open themselves (Terminal on macOS, PowerShell on Windows).
- **Say exactly where it is.** Name the place as they see it, and tell them to click inside it before typing, because keystrokes go to the chat box until they do.
- **Do not take "done" on faith.** Read the terminal yourself if you can. If you cannot, ask them to paste its last lines. It is finished only when it prints `Signed in as`. If it is still on the password prompt, tell them where to type. Do not offer a one-click "I'm done" reply.
- **If typing in your panel does not work,** give them the one command to paste into their own terminal app, and say how to open it.

**Say:** "One step only you can do, so your password stays private. Open <the terminal> and click inside it. Paste this and press Enter: `<next.command>`. It will ask for your Gradescope password. Nothing shows as you type. That is normal. Press Enter when you're done, and tell me what it says."

If it prints a wrong-password message, **Say:** "Gradescope didn't accept that password. Run the same command again and re-type it carefully." Do not suggest more than two retries: repeated failures can lock the account.

If the person's app has no terminal at all (Claude Desktop alone), use the `gradescope_login` tool instead. Ask for the password in the chat, pass it straight to the tool, and never repeat it back.

## Step 5: verify (you run this)

```bash
npx -y gradescope-mcp@latest doctor --json
```

Output is `{"allOk": true, "checks": [{"id": "node", "ok": true, "line": "..."}, ...]}` with checks `node`, `signed_in` and `account`. `account` makes one real request to Gradescope. When `allOk` is false, each failed check's `line` names its fix. Apply it, then run doctor again.

When `allOk` is true, **Say:** "All set. Fully quit and reopen <the apps in `restart`>, then ask me: What's due this week?" If `restart` is empty, skip the restart and **Say:** "All set. Ask me: What's due this week?"

The install is done when `doctor` reports `allOk: true` and the restarted app answers that question with their real courses (it calls `list_courses` and `list_assignments`).

## After the install

- Asking a question never needs a sign-in step. The saved login is used, and renewed when it expires.
- If something goes wrong later, run `npx -y gradescope-mcp@latest doctor` and see [docs/troubleshooting.md](docs/troubleshooting.md).
