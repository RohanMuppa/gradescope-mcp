/**
 * MCP server creation and tool registration.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerClearCacheTool } from "./tools/clear-cache.js";
import { registerAssignmentDateTools } from "./tools/assignment-dates.js";
import { registerCourseTools } from "./tools/courses.js";
import { registerDownloadTool } from "./tools/download.js";
import { registerExtensionTools } from "./tools/extensions.js";
import { registerMemberTools } from "./tools/members.js";
import { registerSubmissionTools } from "./tools/submissions.js";
import type { GsContext } from "../gradescope/api.js";
import { registerAuthTools, SERVER_INSTRUCTIONS } from "./tools/auth.js";
import { onAccountChange } from "../auth/session.js";
import { TTLCache } from "../utils/cache.js";
import type { FetchLike } from "../gradescope/auth.js";

/**
 * Create and configure the MCP server instance.
 * Registers all available tools.
 *
 * @param opts.fetch - Optional fetch override (tests)
 * @returns Object containing configured MCP server and cache instance
 */
export function createServer(
  opts: { fetch?: FetchLike; limiter?: GsContext["limiter"]; sleep?: GsContext["sleep"] } = {}
): { server: McpServer; cache: TTLCache } {
  const cache = new TTLCache();
  // Another process signing out or switching account must not leave this one serving stale data.
  onAccountChange(() => cache.clear());
  const server = new McpServer(
    {
      name: "gradescope-mcp",
      version: "1.2.2",
    },
    { instructions: SERVER_INSTRUCTIONS }
  );

  // Sign-in tools come first so gradescope_login leads tools/list; data tools register after.
  registerAuthTools(server, { ...opts, cache });
  const ctx: GsContext = { fetch: opts.fetch, cache, limiter: opts.limiter, sleep: opts.sleep };
  registerCourseTools(server, ctx);
  registerSubmissionTools(server, ctx);
  registerMemberTools(server, ctx);
  registerExtensionTools(server, ctx);
  registerAssignmentDateTools(server, ctx);
  registerDownloadTool(server, ctx);
  registerClearCacheTool(server, cache);

  return { server, cache };
}
