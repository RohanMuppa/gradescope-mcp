/**
 * Terminal subcommands: login, logout, status.
 * Not server mode, so writing to stdout is fine here.
 */

import { createInterface } from "node:readline/promises";
import type { Readable } from "node:stream";
import { authStatus, loginAndSave, logout, logoutMessage } from "./auth/session.js";
import type { FetchLike } from "./gradescope/auth.js";
import { GradescopeError } from "./utils/errors.js";
import { formatDoctor, runDoctor } from "./doctor.js";
import { runFreshUser } from "./fresh-user.js";
import { defaultDeps, formatSetup, runSetup, type SetupDeps } from "./setup.js";

export const CLI_COMMANDS = ["login", "logout", "status", "setup", "doctor", "fresh-user", "help", "--help", "-h"];

export interface CliIO {
  stdin: Readable & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  stdout: { write: (s: string) => unknown; isTTY?: boolean };
  stderr: { write: (s: string) => unknown };
  fetch?: FetchLike;
  promptEmail?: () => Promise<string>;
  promptPassword?: () => Promise<string>;
  promptLine?: (question: string) => Promise<string>;
  setupDeps?: Partial<SetupDeps>;
  nodeVersion?: string;
}

const USAGE = `Usage:
  gradescope-mcp                 Run the MCP server (what your AI app starts)
  gradescope-mcp login           Sign in to Gradescope (asks for email, then password)
  gradescope-mcp login --email you@school.edu
                                 Skip the email question, ask only for the password
  gradescope-mcp login --email you@school.edu --password-stdin
                                 Non-interactive: password is read from stdin
  gradescope-mcp setup [--email you@school.edu] [--replace] [--json]
                                 Add the server to Claude Desktop, Claude Code, Cursor and Codex
  gradescope-mcp doctor [--json] Check Node, the saved sign-in and one real request
  gradescope-mcp status          Show who is signed in
  gradescope-mcp logout          Delete the saved login
  gradescope-mcp fresh-user [--restore | --status] [--dry-run]
                                 For maintainers: try the install as a new user, then undo it
`;

interface LoginArgs {
  email?: string;
  passwordStdin: boolean;
}

function parseLoginArgs(args: string[]): LoginArgs | string {
  const out: LoginArgs = { passwordStdin: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--password-stdin") out.passwordStdin = true;
    else if (a === "--email") {
      const v = args[++i];
      if (!v) return "--email needs a value.";
      out.email = v;
    } else if (a.startsWith("--email=")) out.email = a.slice("--email=".length);
    else if (a === "--password" || a.startsWith("--password=")) {
      return "Passwords are not accepted as arguments (they would show up in your shell history). Use --password-stdin.";
    } else return `Unknown option: ${a}`;
  }
  return out;
}

async function readAll(stream: Readable): Promise<string> {
  stream.setEncoding("utf8");
  let data = "";
  for await (const chunk of stream) data += chunk;
  return data;
}

function readHidden(question: string, io: CliIO): Promise<string> {
  return new Promise((resolve, reject) => {
    const { stdin } = io;
    io.stdout.write(question);
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let buf = "";
    const finish = (err?: Error) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode?.(false);
      stdin.pause();
      io.stdout.write("\n");
      if (err) reject(err);
      else resolve(buf);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish();
        if (ch === "\u0003") return finish(new Error("Cancelled."));
        if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readLine(question: string, io: CliIO): Promise<string> {
  const rl = createInterface({ input: io.stdin, output: io.stdout as NodeJS.WritableStream });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

function describe(err: unknown): string {
  return err instanceof GradescopeError || err instanceof Error ? err.message : String(err);
}

async function loginCommand(args: string[], io: CliIO): Promise<number> {
  const parsed = parseLoginArgs(args);
  if (typeof parsed === "string") {
    io.stderr.write(`${parsed}\n\n${USAGE}`);
    return 2;
  }

  try {
    let email = parsed.email?.trim();
    let password: string;

    if (parsed.passwordStdin) {
      if (!email) {
        io.stderr.write("--password-stdin needs --email, because stdin carries the password.\n");
        return 2;
      }
      password = (await readAll(io.stdin)).replace(/\r?\n$/, "");
    } else {
      if (!io.stdin.isTTY && !io.promptPassword) {
        io.stderr.write(
          "No terminal to ask for a password. Use: gradescope-mcp login --email you@school.edu --password-stdin\n"
        );
        return 2;
      }
      email ||= (await (io.promptEmail ?? (() => readLine("Gradescope email: ", io)))()).trim();
      password = await (io.promptPassword ?? (() => readHidden("Gradescope password: ", io)))();
    }

    if (!email || !password) {
      io.stderr.write("Email and password are both required.\n");
      return 2;
    }

    io.stdout.write("Signing in...\n");
    const result = await loginAndSave(email, password, { fetch: io.fetch });
    io.stdout.write(
      `Signed in as ${result.email}. Your login is saved (${result.storedAt}), so you won't be asked again.\n`
    );
    return 0;
  } catch (err) {
    io.stderr.write(`${describe(err)}\n`);
    return 1;
  }
}

async function setupCommand(args: string[], io: CliIO): Promise<number> {
  let json = false;
  let replace = false;
  let email: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") json = true;
    else if (a === "--replace") replace = true;
    else if (a === "--email") email = args[++i];
    else if (a.startsWith("--email=")) email = a.slice("--email=".length);
    else {
      io.stderr.write(`Unknown option: ${a}\n\n${USAGE}`);
      return 2;
    }
  }
  const result = await runSetup({ replace, email }, io.setupDeps);
  io.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSetup(result));
  return result.state === "no_app" ? 1 : 0;
}

async function doctorCommand(args: string[], io: CliIO): Promise<number> {
  const unknown = args.find((a) => a !== "--json");
  if (unknown) {
    io.stderr.write(`Unknown option: ${unknown}\n\n${USAGE}`);
    return 2;
  }
  const result = await runDoctor({ fetch: io.fetch, nodeVersion: io.nodeVersion });
  io.stdout.write(args.includes("--json") ? `${JSON.stringify(result, null, 2)}\n` : formatDoctor(result));
  return result.allOk ? 0 : 1;
}

export async function runCli(argv: string[], io: CliIO): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case "login":
      return loginCommand(rest, io);
    case "setup":
      return setupCommand(rest, io);
    case "doctor":
      return doctorCommand(rest, io);
    case "fresh-user":
      return runFreshUser(rest, {
        deps: defaultDeps(io.setupDeps),
        out: (s) => io.stdout.write(s),
        err: (s) => io.stderr.write(s),
        stdinIsTTY: io.stdin.isTTY === true,
        stdoutIsTTY: io.stdout.isTTY === true,
        prompt: io.promptLine ?? ((question) => readLine(question, io)),
      });
    case "logout": {
      try {
        const r = await logout({ fetch: io.fetch });
        io.stdout.write(`${logoutMessage(r)}\n`);
        return r.envStillSet ? 1 : 0;
      } catch (err) {
        if (err instanceof GradescopeError && err.code === "AUTH_IN_PROGRESS") {
          io.stderr.write(`Not signed out: a sign-in is in progress, so nothing was deleted. ${err.message}\n`);
          return 2;
        }
        throw err;
      }
    }
    case "status": {
      const s = await authStatus();
      io.stdout.write(
        s.signedIn
          ? `Signed in as ${s.email} (${s.source === "env" ? "from GRADESCOPE_EMAIL / GRADESCOPE_PASSWORD" : `saved in ${s.storedAt}`}).\n`
          : "Not signed in. Run: gradescope-mcp login\n"
      );
      return s.signedIn ? 0 : 1;
    }
    case "help":
    case "--help":
    case "-h":
      io.stdout.write(USAGE);
      return 0;
    default:
      io.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
      return 2;
  }
}
