#!/usr/bin/env node

/**
 * Gradescope MCP entry point.
 * No arguments: run the MCP server on stdio (stdout reserved for JSON-RPC).
 * With a subcommand (login, logout, status): run the terminal CLI instead.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runCli } from "./cli.js";
import { createServer } from "./mcp/server.js";
import { enableStdoutGuard, log } from "./utils/logger.js";

async function runServer(): Promise<void> {
  // Enable stdout guard immediately to prevent stdout corruption
  enableStdoutGuard();

  process.on("unhandledRejection", (reason) => {
    log("ERROR", "Unhandled Promise Rejection:", reason);
  });

  process.on("SIGINT", () => {
    log("INFO", "Shutting down gracefully (SIGINT)");
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    log("INFO", "Shutting down gracefully (SIGTERM)");
    process.exit(0);
  });

  try {
    const { server } = createServer();
    await server.connect(new StdioServerTransport());
    log("INFO", "Gradescope MCP Server running on stdio");
  } catch (error) {
    log("ERROR", "Failed to start server:", error);
    process.exit(1);
  }
}

const args = process.argv.slice(2);

if (args.length === 0) {
  void runServer();
} else {
  runCli(args, {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  }).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    }
  );
}
