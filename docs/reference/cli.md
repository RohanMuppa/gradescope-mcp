# Commands

For anyone running `gradescope-mcp` in a terminal: every command, flag and exit code.

`gradescope-mcp` with no arguments runs the MCP server on stdio. Your AI app starts it. Every other command runs in a terminal. Use `npx -y gradescope-mcp@latest <command>`, or `gradescope-mcp <command>` if you installed it globally.

## setup

```bash
gradescope-mcp setup [--email you@school.edu] [--replace] [--json]
```

Adds the server to every AI app it finds: Claude Desktop and Cursor by editing their config files, Claude Code (`claude mcp add --scope user`) and Codex (`codex mcp add`) through their own CLIs. Running it again changes nothing that is already right. It never overwrites a `gradescope` entry that runs something else unless you pass `--replace`, and it leaves a config file that is not valid JSON untouched.

- `--email` puts the address into the sign-in command it prints.
- `--json` prints one object. Without it, setup prints plain lines.

The object has these fields:

- `state`: `ready_for_sign_in`, `signed_in` (a login is already saved), or `no_app` (none found).
- `apps[]`: `{app, outcome}` with `outcome` one of `added`, `current`, `replaced`, `different_left`, `failed`. A `failed` entry also has a `message`.
- `restart[]`: the apps that must be restarted to load the server.
- `next`: `{command, needsHuman}`. For `ready_for_sign_in`, `command` is the `login` command and `needsHuman` is `true`. For `signed_in`, `command` is the `doctor` command and `needsHuman` is `false`. For `no_app`, `command` is `null`.

Exit code: 0, or 1 when `state` is `no_app`.

```json
{"state": "ready_for_sign_in", "apps": [{"app": "Claude Desktop", "outcome": "added"}, {"app": "Codex", "outcome": "current"}], "restart": ["Claude Desktop"], "next": {"command": "npx -y gradescope-mcp@latest login --email you@school.edu", "needsHuman": true}}
```

## login

```bash
gradescope-mcp login [--email you@school.edu] [--password-stdin]
```

Asks for your email (skipped with `--email`), then your password, hidden as you type. Prints `Signed in as <email>` when Gradescope accepts it. With `--password-stdin`, the password is read from standard input and `--email` is required, for scripts: `echo "$PW" | gradescope-mcp login --email you@school.edu --password-stdin`. A password is never accepted as an argument. Without a terminal and without `--password-stdin`, it exits 2.

Exit code: 0 signed in, 1 Gradescope refused or failed, 2 wrong usage.

## doctor

```bash
gradescope-mcp doctor [--json]
```

Runs three checks: `node` (version 22 or newer), `signed_in` (a login is saved), and `account` (one real request for your account page, skipped when you are not signed in). With `--json` it prints `{allOk, checks: [{id, ok, line}]}`. Each failed `line` says how to fix it. It never prints your password. Exit code: 0 when `allOk`, else 1.

## status

Shows who is signed in and where the login is saved. Exit code: 0 signed in, 1 not signed in.

## logout

Ends the session on gradescope.com and deletes the saved login. Exit code: 0 done, 1 when `GRADESCOPE_EMAIL` and `GRADESCOPE_PASSWORD` are still set, 2 when a sign-in was in progress and nothing was deleted.

## fresh-user

```bash
gradescope-mcp fresh-user [--sign-in-only] [--dry-run] [--yes-i-am-human]
gradescope-mcp fresh-user --restore [--adopt-bak] [--dry-run] [--yes-i-am-human]
gradescope-mcp fresh-user --status
```

For maintainers. Sets aside this computer's Gradescope MCP setup so the install can be tried as a brand-new user, then puts it back. How to use it: [Test the new-user flow](../internals/releasing.md#test-the-new-user-flow). It never signs out of Gradescope, because `/logout` ends every session of the account.

With no flag, a reset records and then removes:

- the `gradescope` entry in the Claude Desktop and Cursor config files;
- the Claude Code entry, with `claude mcp remove gradescope -s user`;
- the Codex entry, through the Codex CLI;
- the saved login, which it moves into the snapshot folder ([where](settings.md#saved-files)).

It changes no other entry in those apps. A second reset is refused until `--restore` has run.

Flags:

- `--sign-in-only`: keep the app entries and set aside only the saved login.
- `--restore`: put back exactly what the reset removed. If a new login was saved since the reset, it keeps the new login in use, keeps the old one as `credentials.json.bak` (`.bak.1`, `.bak.2` when that name is taken), and says so. An app entry that is exactly the one `setup` adds is replaced by the original. A different entry is kept, reported, and left in the snapshot. It deletes the snapshot only after everything is back. Running it twice is safe.
- Codex entries that `codex mcp add` cannot write back exactly (for example a working folder, timeouts or an HTTP server) are left in place and reported.
- `--status`: print what is set aside, and whether a hand-made `credentials.json.bak` exists.
- `--dry-run`: with a reset or `--restore`, print what would change and change nothing.
- `--adopt-bak`: with `--restore` and no snapshot, put a hand-made `credentials.json.bak` back as the saved login.
- `--yes-i-am-human`: skip the AI agent and CI check and the typed word. A terminal is still required. It is for a maintainer's own scripts.

A reset or `--restore` runs only when all of these hold:

- Standard input and standard output are both terminals.
- `CI` is not set, and no variable that an AI agent's shell sets is present, such as `CLAUDECODE`, `AI_AGENT`, `CODEX_SANDBOX`, `CURSOR_AGENT` or `GEMINI_CLI`. The full list is `AGENT_ENV_VARS` in `src/fresh-user.ts`.
- The person types `reset` (or `restore`) at the prompt.

`--status`, `--dry-run` and `--help` always run. Every output line starts with `Gradescope MCP: `.

Exit code: 0 done or nothing to do, 1 some items could not be removed or put back (the rest stays in the snapshot, so fix what it printed and run it again), 2 refused, cancelled or wrong usage.

## help

`gradescope-mcp help` prints the usage text. Unknown commands exit 2.
