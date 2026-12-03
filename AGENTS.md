# Gradescope MCP: rules for contributors

For people and AI agents changing this repository. `CLAUDE.md` imports this file, so every agent reads the same rules. Installing the server for someone instead? That is [LLMs.md](LLMs.md).

The server lets an AI app read a student's Gradescope courses and grades, and download their graded work. It signs in with an email and password over plain HTTP requests. There is no browser, no two-factor step, and no school preset. Gradescope has no public API, so every page is read from HTML.

## Read before you change

Find the area you are changing. Read its doc first, and update that doc in the same PR.

| You are changing | Read first | Also update when a user would notice |
|------------------|------------|--------------------------------------|
| Sign-in: `src/auth/`, `src/gradescope/auth.ts`, sign-in text in `src/mcp/tools/auth.ts` | [docs/internals/sign-in.md](docs/internals/sign-in.md) | `docs/sign-in.md`, `docs/troubleshooting.md` |
| Downloads: `src/download/`, `src/mcp/tools/download.ts` | [docs/internals/downloads.md](docs/internals/downloads.md) | `docs/reference/tools.md` |
| A tool's arguments or output: `src/mcp/tools/` | [docs/reference/tools.md](docs/reference/tools.md) | README tool list, for a new tool |
| A command or flag: `src/cli.ts`, `src/setup.ts`, `src/doctor.ts` | [docs/reference/cli.md](docs/reference/cli.md) | [LLMs.md](LLMs.md), for anything the install steps use |
| A setting, a saved file or an environment variable: `src/auth/credentials.ts`, `src/utils/lifecycle.ts` | [docs/reference/settings.md](docs/reference/settings.md) | |
| Requests, parsers, errors: `src/gradescope/`, `src/utils/errors.ts` | [docs/internals/architecture.md](docs/internals/architecture.md) | `docs/troubleshooting.md`, for a new error code |
| CI, versions, publishing: `.github/workflows/` | [docs/internals/releasing.md](docs/internals/releasing.md) | |

New to the code? Start with [docs/internals/architecture.md](docs/internals/architecture.md).

## Where each fact lives

Every fact has one home. Everywhere else links to it.

| Doc | Reader | Holds |
|-----|--------|-------|
| `README.md` | a student | what it does, the one install prompt, doing it yourself, things to ask |
| `LLMs.md` | an agent installing it for a student | the install steps and the messages to say, and nothing else |
| `llms.txt` | any AI agent that finds the repo | links to the pages below, and no instructions |
| `docs/sign-in.md`, `docs/troubleshooting.md` | a student with a question or a problem | how to use it and how to fix it |
| `docs/reference/` | anyone who needs the exact behavior | every tool, command and setting |
| `docs/internals/` | someone changing the code | how it works and why it is that way |
| `CHANGELOG.md` | anyone asking "did this change?" | what changed in each version |
| `NOTICE` | anyone reusing the code | the third-party code this project ports |

## How to keep the docs true

- **One home.** Do not paste a fact into a second file. Link to its home.
- **Name the reader.** Each page opens with a line that starts "For ".
- **Write the reason next to the rule.** When the code does something because of a failure someone hit, add a `**Why:**` line, with the date for anything seen on the real site.
- **Delete what stopped being true** in the same PR. History goes in `CHANGELOG.md`.
- **A doc that misled you is a bug.** Fix the doc or example in the same PR, not only your change.
- **`LLMs.md` and this file stay short.** Both are read in full every time, so CI enforces a word limit on each. Detail goes in `docs/`.
- **Examples use made-up people.** Write `you@school.edu`, `jdoe` and "Example University". Never put a real email, name, or school in the repo.

## Changing behavior

- **Additive only** for tool names, response fields, flags, settings, and files on disk. Add a field. Never rename, remove or repurpose one.
- **"Could not read it" is never "there is none."** A failed request must not come back as an empty list or a zero. A score not released reads "not released".
- **Write tools need `confirm: true`** and return a preview otherwise. They have only run against fakes.
- **Never call `/logout` in a test against a real account.** It ends every session of the account.
- **Never run `gradescope-mcp fresh-user` yourself.** It sets aside a person's app setup and login to test a fresh install. Tell the human the command ([fresh-user](docs/reference/cli.md#fresh-user)).
- **Unsubmitted rows are never opened.** Opening a timed quiz that has no submission can start its clock.
- **A running agent sees only tool descriptions and tool answers.** Guidance an agent needs while using the server belongs in the tool text and error messages, mainly `SERVER_INSTRUCTIONS` in `src/mcp/tools/auth.ts` and `SIGN_IN_STEPS` in `src/auth/session.ts`.
- **A password never goes into a command line, a log, or a tool answer.**

## Every PR

- `npm run build` and `npm run test:run` pass.
- Docs updated as above, or the PR says the change is not user-visible.
- A change that ships to users (anything under `src/`, `README.md` or `package.json`) bumps `version` in `package.json` and `package-lock.json`, and adds a line under that version in `CHANGELOG.md`. See [docs/internals/releasing.md](docs/internals/releasing.md).
- Commit subjects are conventional commits: `feat:`, `fix:`, `docs:`, `test:`, `ci:`, `chore:`.
- No AI attribution anywhere: no `Co-Authored-By` trailers and no "Generated with" lines in commits, PR text, code comments or docs.
- Tests never touch a real login or a real app config. Use `useTempConfigDir` and the fakes in `tests/helpers/`. The live smoke test runs only with `GRADESCOPE_LIVE=1`.

## What CI checks for you

`tests/docs/` runs in `npm run test:run`. It fails, and names what to fix, when:

- a relative link, an `#anchor`, or a `src/` or `tests/` path named in a doc points at nothing;
- a page grows past its word limit or does not open with its reader line, or `llms.txt` stops being a short index;
- `CHANGELOG.md` has no entry for the version in `package.json`;
- a page under `docs/` is not named in this file, or `CLAUDE.md` stops importing this file;
- a registered tool, error code or environment variable is missing from its reference page;
- a doc contains a real maintainer email or school name, or a claim that stopped being true.
