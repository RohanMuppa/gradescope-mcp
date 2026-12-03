# Sign-in internals

For anyone changing sign-in. How the server signs in, keeps a login, and stays safe when several processes share it. For how a person signs in, see [Signing in](../sign-in.md).

## How a login works

`loginToGradescope` in `src/gradescope/auth.ts` fetches the login form, posts the email and password with the form's CSRF token, and reads the cookies from the answer. A good login answers 302 to an absolute `/account` URL and sets `signed_token` and `remember_me`. A bad one re-renders the login form with 200, which becomes `INVALID_CREDENTIALS`.

Facts measured on the real site (2026-12-02):

- Pages answer **401**, not a redirect, when you are not signed in.
- Only the `signed_token` cookie authenticates.
- Cookies last about 20 years.
- `/logout` ends **every** session of the account, so signing out in one place signs out everywhere.

## Where the login is kept

`src/auth/credentials.ts` owns the saved file: email, password, and cookies, in `credentials.json` (0600) inside a 0700 folder ([settings](../reference/settings.md)). Saves go through a temp file and a rename, so a reader never sees half a file. `GRADESCOPE_EMAIL` and `GRADESCOPE_PASSWORD` override the file.

`src/auth/session.ts` holds the session in memory and decides when to renew it:

- `getSession` returns saved cookies with no network call. It re-reads the file every time, so cookies another process just minted are picked up.
- `refreshSession` runs when Gradescope rejects the cookies. Parallel calls in one process share one attempt.
- `loginAndSave` and `logout` change what is saved. Both hold the lock.

## Many processes, one login

Each AI app window starts its own server. They take turns through a directory lock (`src/auth/lock.ts`, `.auth.lock`). The lock records the owner's pid and a nonce, and a lock whose owner process is gone is taken over. Under the lock, `refreshSession` re-reads the saved cookies first. If they differ from the rejected ones, another process already signed in, so it adopts them instead of signing in again. **Why:** two processes that sign in at once would each replace the other's cookies.

When a saved password is rejected, the server writes a 60-second cooldown (`auth-cooldown.json`) and stops signing in automatically until it ends. **Why:** repeated bad logins can lock the account. `loginAndSave` removes the cooldown.

`logout` waits for a sign-in in progress. If that does not finish in 30 seconds it throws `AUTH_IN_PROGRESS` and deletes nothing. The CLI exits 2 in that case.

## What the AI is told

An agent sees only tool descriptions, tool answers, and `SERVER_INSTRUCTIONS` (`src/mcp/tools/auth.ts`). It never reads these docs. So guidance such as "never call `gradescope_logout` to recover from an error" lives in the tool text. Change that text and the matching test in `tests/mcp/auth-tools.test.ts` together.

Every message that tells an agent how to sign someone in uses `SIGN_IN_STEPS` from `src/auth/session.ts`: the person runs `login` in a terminal, and `gradescope_login` is only for someone with no terminal. **Why:** the server instructions used to say "ask for the password, then call `gradescope_login`" while [LLMs.md](../../LLMs.md) said the password must never enter the chat. An agent got both and could follow either (fixed in 1.2.0).
