#!/usr/bin/env node

/**
 * Gradescope MCP entry point.
 * No arguments: run the MCP server on stdio (stdout reserved for JSON-RPC).
 * With a subcommand (login, logout, status): run the terminal CLI instead.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runCli } from "./cli.js";
import { createServer } from "./mcp/server.js";
import { dropSessionMemory } from "./auth/session.js";
import { idleMsFromEnv, startLifecycle } from "./utils/lifecycle.js";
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
    const { server, cache } = createServer();
    const transport = new StdioServerTransport();
    const lifecycle = startLifecycle({
      stdin: process.stdin,
      parentPid: process.ppid,
      idleMs: idleMsFromEnv(),
      onIdle: () => {
        dropSessionMemory();
        cache.clear();
        log("INFO", "Idle: dropped the in-memory session and cache");
      },
      onExit: (reason) => {
        log("INFO", `Exiting: ${reason}`);
        process.exit(0);
      },
    });
    await server.connect(transport);
    const onMessage = transport.onmessage;
    transport.onmessage = (message) => {
      lifecycle.touch();
      onMessage?.(message);
    };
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
