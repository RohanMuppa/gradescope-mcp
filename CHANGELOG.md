# Changelog

Newest first. A simplified git log for the next agent.

## 2026-12-02 · main @ 72a94b2 (merged from worktree-agent-ad2cc9dca868e57a9) · not deployed (not on npm)
Data tools. Parity with nyuoss/gradescope-api plus more: `list_courses`, `list_assignments`, `get_grades`, `list_submissions`, `get_assignment_submission`, `upload_submission`, `get_course_members`, `get_graders` (experimental), `get_extensions`, `update_extension`, `update_assignment_dates`, `download_course_content`. Files: `src/gradescope/{api,html,parse-*}.ts`, `src/mcp/tools/{courses,submissions,members,extensions,assignment-dates,download}.ts`, `src/download/*`, `src/utils/dates.ts`, `NOTICE`, README.
- New dependency: `cheerio` (HTML parsing). New error code `NOT_AUTHORIZED`.
- `gradescopeFetch` no longer re-logs in on a role-denied 401 (JSON body "not authorized"); `gsRequest` turns it into NOT_AUTHORIZED. A plain 401 still re-logs in once. 429 now carries Retry-After and `gsRequest` retries twice.
- Write tools (`upload_submission`, `update_extension`, `update_assignment_dates`) need `confirm: true`, otherwise they return a preview. They have only run against fakes, never the real site.
- `createServer` now makes its own cache (was module-level) so tests are isolated.
- Real-site facts found: staff `/courses/:id` shows only a recent subset, staff must read `/courses/:id/assignments`; staff assignment `id` is not numeric, use the url; graded copy `GET .../submissions/:sid.pdf` answers 200 application/pdf directly; roster has `js-rosterName` user ids only for some rows.
- Live end-to-end check on the real account: one course downloaded 102 files (76 PDFs, all valid %PDF), 0 problems; re-run counts fixed to match.
- Download state lives in `<folder>/.gradescope-sync.json` (0600), keyed by ids. Rows with no submission link (Submit button or plain text) are never opened.

## 2026-12-02 · main @ 5cbc441 · not deployed (not on npm)
Sign-in for students: chat tools (`gradescope_login`, `gradescope_auth_status`, `gradescope_logout`) and CLI (`gradescope-mcp login|logout|status`, `--password-stdin` for agents). Credentials saved to `~/.config/gradescope-mcp/credentials.json` (0600). Files: `src/auth/*`, `src/gradescope/{auth,client}.ts`, `src/cli.ts`, `src/mcp/tools/auth.ts`, README.
- Verified on the real site: unauthenticated pages return **401** (not a redirect); only the `signed_token` cookie matters; cookies last ~20 years; **/logout ends every session of the account**, so never call it in tests against a real account.
- Data code must use `gradescopeFetch()` (re-logs in once on 401, single-flight, cross-process lock).
- Server exits when stdin closes or its parent dies; idle RSS ~46 MB.
- Sanitized real pages in `tests/fixtures/real/`; live smoke test runs only with `GRADESCOPE_LIVE=1`.
