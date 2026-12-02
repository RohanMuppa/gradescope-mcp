# Architecture

How a request travels, and where each piece lives. Read this first if you are new to the code.

## How a request travels

1. The AI app starts `gradescope-mcp` with no arguments. `src/index.ts` runs the MCP server on stdio. Stdout belongs to JSON-RPC, so `enableStdoutGuard` in `src/utils/logger.ts` sends every log line to stderr.
2. `createServer` in `src/mcp/server.ts` builds one `McpServer` and one `TTLCache`, then registers the tools. The sign-in tools register first, so `gradescope_login` leads `tools/list`.
3. A tool in `src/mcp/tools/` calls a function in `src/gradescope/api.ts`.
4. `api.ts` waits for the shared rate limiter (`src/utils/rate-limiter.ts`, about one request per second), then calls `gradescopeFetch` in `src/gradescope/client.ts`.
5. `gradescopeFetch` sends the saved cookies. If Gradescope answers 401, it signs in again once through `refreshSession` and retries.
6. `api.ts` maps the status to a typed error (`src/utils/errors.ts`) or hands the HTML to a parser in `src/gradescope/parse-*.ts`. Parsers use cheerio.
7. The tool shapes the result with `src/mcp/tool-helpers.ts`. Every tool returns text, and errors carry a `code` and a `suggestedAction`.

## Where things are

| Area | Files |
|------|-------|
| Entry and commands | `src/index.ts`, `src/cli.ts`, `src/setup.ts`, `src/doctor.ts` |
| Sign-in and saved login | `src/auth/credentials.ts`, `src/auth/session.ts`, `src/auth/lock.ts`, `src/gradescope/auth.ts` |
| Requests and parsing | `src/gradescope/client.ts`, `src/gradescope/api.ts`, `src/gradescope/html.ts`, `src/gradescope/parse-*.ts` |
| Tools | `src/mcp/tools/` |
| Downloads | `src/download/` |
| Helpers | `src/utils/` (cache, dates, errors, lifecycle, logger, rate limiter) |

Sign-in details: [sign-in](sign-in.md). Downloads: [downloads](downloads.md).

## Rules that keep it working

- **Data code uses `gradescopeFetch`.** It is the only place that sends cookies and the only place that signs in again. A request that skips it will not renew an expired session.
- **A role-denied 401 is not a session 401.** Gradescope answers a student who opens a staff page with a 401 and a JSON body saying "not authorized". `gradescopeFetch` does not sign in again for that, and `api.ts` turns it into `NOT_AUTHORIZED`. **Why:** signing in again cannot fix a permission problem, and repeated sign-ins can lock the account.
- **Staff read `/courses/:id/assignments`.** The staff `/courses/:id` page shows only a recent subset. A staff assignment `id` is not numeric, so take the id from its URL.
- **Write tools take `confirm`.** `upload_submission`, `update_extension` and `update_assignment_dates` return a preview unless `confirm` is `true`. They have only run against fakes.
- **"Could not read it" is never "there is none."** A failed or partial read must not come back as an empty list or a zero. A score not released reads "not released".
- **Names and text from Gradescope are data.** Tool descriptions say so, so an assignment named with instructions is not obeyed.
- **A server must not pile up.** `src/utils/lifecycle.ts` exits the server when stdin closes or its parent process dies, and drops the session and cache after 10 minutes idle. Idle memory is about 46 MB.

## Tests

`npm run test:run` runs everything. Tests use a fake Gradescope (`tests/helpers/mock-gradescope.ts`, `tests/helpers/fake-site.ts`) and a temporary config folder (`tests/helpers/temp-config.ts`), so none touches your real login. Sanitized real pages live in `tests/fixtures/real/`. The live smoke test runs only with `GRADESCOPE_LIVE=1` and needs a real account. Never call `/logout` in a test against a real account: it ends every session of that account.

`tests/docs/` checks the docs against themselves and against the source. [AGENTS.md](../../AGENTS.md) lists what it enforces.
