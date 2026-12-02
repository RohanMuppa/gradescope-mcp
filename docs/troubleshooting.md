# Troubleshooting

Start with this command. It checks Node, your saved login, and one real request to Gradescope, and says what to fix:

```bash
npx -y gradescope-mcp@latest doctor
```

## Messages and what to do

Each code is what the server returns in an error. Your AI usually turns it into plain words.

| Code | What it means | What to do |
|------|---------------|------------|
| `AUTH_REQUIRED` | Nobody is signed in. | Run `npx -y gradescope-mcp@latest login`, or ask your AI to sign you in. |
| `AUTH_EXPIRED` | Gradescope ended the session and the server could not renew it. | Sign in again with `login`. |
| `INVALID_CREDENTIALS` | Gradescope did not accept that email and password. | Re-type both. If you use "Log in with your school", set a password first: [Signing in](sign-in.md#if-you-use-log-in-with-your-school). If you changed your password, run `login` again. Automatic sign-in pauses for a minute after a rejection. |
| `AUTH_IN_PROGRESS` | Another sign-in is running on this computer. | Wait a few seconds and try again. `logout` exits with code 2 and deletes nothing in this case. |
| `NETWORK_ERROR` | The server could not reach Gradescope. | Check your internet connection and try again. |
| `RATE_LIMITED` | Gradescope asked the server to slow down. | Wait a minute. The server already backs off and retries twice. |
| `NOT_AUTHORIZED` | The page is for instructors or TAs and you are a student in that course. | Not a sign-in problem, so do not sign in again. Use a course where you are staff, or a student tool. |
| `FORBIDDEN` | Gradescope refused the request. | Check you can open that course or assignment on gradescope.com. |
| `NOT_FOUND` | The course, assignment, or download link does not exist or has expired. | Ask your AI to list your courses again for current ids. |
| `VALIDATION_ERROR` | An argument was wrong, such as a folder the server refuses to save into. | Read the message. It names the problem and a fix. |
| `PARSE_FAILED` | Gradescope's page looked different than expected. | Gradescope may have changed its site. [Report it](https://github.com/RohanMuppa/gradescope-mcp/issues). |
| `UNKNOWN_ERROR` | Something else went wrong. | Run `doctor`, then [report it](https://github.com/RohanMuppa/gradescope-mcp/issues) with its output. |

## The AI says it can't find Gradescope

Fully quit and reopen the app. Run `npx -y gradescope-mcp@latest setup` to register the server again, and read its output: an app with a different `gradescope` entry reports `different_left` and is not changed. Add `--replace` to change it.

## A download stopped early

`download_course_content` stops cleanly at `maxFiles` (500), `maxMinutes` (8), `maxTotalMB` (2048), or when sign-in is lost. Ask again and it continues. Files already saved are skipped. Items waiting on grades are tried again.

## Items missing from a download

An assignment that is not submitted yet is never opened, because opening an unsubmitted timed quiz can start its clock. Image-only submissions are not saved yet. Typed (online) assignments have no PDF, so only the score note is saved. The summary file in the download folder (`Gradescope download summary.md`) lists the problems and the courses skipped on purpose, with reasons. Details: [Downloads](internals/downloads.md).

## Still stuck

Open an [issue](https://github.com/RohanMuppa/gradescope-mcp/issues) with the output of `doctor`. It never prints your password.
