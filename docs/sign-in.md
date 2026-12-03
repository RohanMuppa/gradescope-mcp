# Signing in

For anyone using the server who wants to sign in, switch accounts or sign out.

You sign in to Gradescope once, with your Gradescope email and password. There is no browser window and no two-factor step. After that the server renews the login by itself.

## Sign in

Run this in a terminal:

```bash
npx -y gradescope-mcp@latest login --email you@school.edu
```

It asks only for your password. Nothing shows as you type, and that is normal. Press Enter when you are done. It is finished when it prints `Signed in as you@school.edu`.

Leave out `--email` and it asks for your email first. If you let your AI app install the server, it gives you this exact command.

An app with no terminal, such as Claude Desktop on its own, can sign you in through the chat tool `gradescope_login`. It asks for your email and password in the chat. Use the terminal command when you can, so your password stays out of the chat.

## If you use "Log in with your school"

You do not have a Gradescope password yet. Set one first:

1. Go to https://www.gradescope.com/reset_password.
2. Enter your school email and open the link Gradescope emails you.
3. Choose a password, then sign in here with your school email and that password.

Your school login keeps working on gradescope.com as before.

## Where your password is kept

Your email and password are saved in `credentials.json`, a private file that only you can read. Its folder for each system is in [settings](reference/settings.md#saved-files).

They are sent to gradescope.com and nowhere else. The AI app never reads the file. The server uses it to sign in again when Gradescope ends your session.

## Check who is signed in

```bash
npx -y gradescope-mcp@latest status
```

You can also ask your AI "Am I signed in to Gradescope?".

## Switch accounts or change your password

Sign in again with the new email or password. The saved login is replaced. Until you do, automatic sign-in pauses for a minute after Gradescope rejects the old password, so it cannot lock your account.

## Sign out

Ask your AI "Sign me out of Gradescope", or run `npx -y gradescope-mcp@latest logout`. That ends the session on gradescope.com and deletes the saved file. Gradescope ends every session of the account when you sign out, so you are signed out on the website too.

If you set `GRADESCOPE_EMAIL` and `GRADESCOPE_PASSWORD` in your app's config, remove them too. They override the saved file. See [settings](reference/settings.md).

## Several AI apps at once

Each AI app window starts its own small server. They share one saved login and take turns when it needs renewing, so they never sign in on top of each other. A server exits when its app closes, and forgets the session and cached data after [a while without use](reference/settings.md#environment-variables).

If sign-in fails, see [troubleshooting](troubleshooting.md).
