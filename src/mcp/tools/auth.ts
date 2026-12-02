/**
 * Sign-in tools: gradescope_login, gradescope_auth_status, gradescope_logout.
 * Descriptions double as instructions for the assistant walking a student through sign-in.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { authStatus, loginAndSave, logout, logoutMessage } from "../../auth/session.js";
import type { FetchLike } from "../../gradescope/auth.js";
import { GradescopeError } from "../../utils/errors.js";
import { errorResponse, toolResponse } from "../tool-helpers.js";

export const SERVER_INSTRUCTIONS =
  "Gradescope tools need the user to be signed in. If any tool returns a not-signed-in error " +
  "(code AUTH_REQUIRED or AUTH_EXPIRED), run the chat sign-in flow: ask for their Gradescope email, " +
  "then their password, then call gradescope_login. Never repeat the password back to the user. " +
  "If they sign in with 'Log in with your school' (SSO), tell them to set a Gradescope password first " +
  "at https://www.gradescope.com/reset_password using their school email.";

export function registerAuthTools(
  server: McpServer,
  opts: { fetch?: FetchLike; cache?: { clear: () => void } } = {}
): void {
  server.registerTool(
    "gradescope_login",
    {
      title: "Sign in to Gradescope",
      description:
        "Sign the user in to Gradescope and save their credentials so they never have to do this again. " +
        "How to use: first ask the user for their Gradescope email, then ask for their password, then call this tool. " +
        "Never echo the password back in chat. " +
        "If the user normally clicks 'Log in with your school' (SSO), they have no Gradescope password yet: " +
        "have them go to https://www.gradescope.com/reset_password, enter their school email, set a password from the emailed link, " +
        "then come back and sign in here with that password. " +
        "If this tool reports a wrong email or password, relay the message in plain English and ask them to re-enter it.",
      inputSchema: z.object({
        email: z.string().min(3).describe("The user's Gradescope email address"),
        password: z.string().min(1).describe("The user's Gradescope password"),
      }),
    },
    async ({ email, password }) => {
      try {
        const result = await loginAndSave(email, password, { fetch: opts.fetch });
        return toolResponse({
          message: `You're signed in to Gradescope as ${result.email}. Your login is saved, so you won't be asked again.`,
          email: result.email,
        });
      } catch (err) {
        if (err instanceof GradescopeError) return errorResponse(err);
        throw err;
      }
    }
  );

  server.registerTool(
    "gradescope_auth_status",
    {
      title: "Gradescope sign-in status",
      description:
        "Check whether the user is signed in to Gradescope, which email is saved (never the password), and where it is stored. " +
        "Use it before asking the user to sign in, or when they ask 'am I signed in?'.",
      inputSchema: z.object({}),
    },
    async () => {
      const status = await authStatus();
      return toolResponse({
        ...status,
        message: status.signedIn
          ? `Signed in as ${status.email}.`
          : "Not signed in. Ask the user for their Gradescope email and password, then call gradescope_login.",
      });
    }
  );

  server.registerTool(
    "gradescope_logout",
    {
      title: "Sign out of Gradescope",
      description:
        "Sign the user out of Gradescope: ends the session on gradescope.com and deletes the saved email, " +
        "password and session from this computer, and clears cached Gradescope data. " +
        "Call it ONLY when the user asks to sign out, switch accounts, or remove their saved login. " +
        "Never call it on your own to recover from an error. Safe to call twice. " +
        "Relay the returned message as-is; to switch accounts, run the sign-in flow afterwards.",
      inputSchema: z.object({}),
      annotations: { destructiveHint: true, idempotentHint: true, readOnlyHint: false },
    },
    async () => {
      const result = await logout({ fetch: opts.fetch });
      opts.cache?.clear();
      return toolResponse({
        message: logoutMessage(result),
        removed: result.removed,
        stillSignedIn: result.envStillSet,
      });
    }
  );
}
