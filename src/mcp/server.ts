/**
 * MCP server creation and tool registration.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerClearCacheTool } from "./tools/clear-cache.js";
import { registerAuthTools, SERVER_INSTRUCTIONS } from "./tools/auth.js";
import { onAccountChange } from "../auth/session.js";
import { TTLCache } from "../utils/cache.js";
import type { FetchLike } from "../gradescope/auth.js";

// Shared cache instance used across all server tools
const cache = new TTLCache();
// Another process signing out or switching account must not leave this one serving stale data.
onAccountChange(() => cache.clear());

/**
 * Create and configure the MCP server instance.
 * Registers all available tools.
 *
 * @param opts.fetch - Optional fetch override (tests)
 * @returns Object containing configured MCP server and cache instance
 */
export function createServer(
  opts: { fetch?: FetchLike } = {}
): { server: McpServer; cache: TTLCache } {
  const server = new McpServer(
    {
      name: "gradescope-mcp",
      version: "1.0.0",
    },
    { instructions: SERVER_INSTRUCTIONS }
  );

  // Sign-in tools come first so gradescope_login leads tools/list; data tools register after.
  registerAuthTools(server, { ...opts, cache });
  registerClearCacheTool(server, cache);

  return { server, cache };
}
