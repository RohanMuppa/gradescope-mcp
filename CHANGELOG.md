# Changelog

Newest first. A simplified git log for the next agent.

## 2026-12-02 · main @ (this commit) · not deployed (not on npm)
Sign-in for students: chat tools (`gradescope_login`, `gradescope_auth_status`, `gradescope_logout`) and CLI (`gradescope-mcp login|logout|status`, `--password-stdin` for agents). Credentials saved to `~/.config/gradescope-mcp/credentials.json` (0600). Files: `src/auth/*`, `src/gradescope/{auth,client}.ts`, `src/cli.ts`, `src/mcp/tools/auth.ts`, README.
- Verified on the real site: unauthenticated pages return **401** (not a redirect); only the `signed_token` cookie matters; cookies last ~20 years; **/logout ends every session of the account**, so never call it in tests against a real account.
- Data code must use `gradescopeFetch()` (re-logs in once on 401, single-flight, cross-process lock).
- Server exits when stdin closes or its parent dies; idle RSS ~46 MB.
- Sanitized real pages in `tests/fixtures/real/`; live smoke test runs only with `GRADESCOPE_LIVE=1`.
