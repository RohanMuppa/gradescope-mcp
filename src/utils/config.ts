/**
 * Cache lifetimes for the Gradescope MCP server, in milliseconds.
 * The server reads no `.env` file: an app starts it in a folder the user did not pick.
 */
export const CACHE_TTLS = {
  courses: 3_600_000,
  assignments: 1_800_000,
} as const;
