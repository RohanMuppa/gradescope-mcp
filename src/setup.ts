/**
 * `gradescope-mcp setup`: register this server in the AI apps found on the computer.
 * Idempotent. Never overwrites a different `gradescope` entry unless `replace` is set.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveCredentials } from "./auth/credentials.js";

export const PACKAGE_SPEC = "gradescope-mcp@latest";
export const LOGIN_COMMAND = `npx -y ${PACKAGE_SPEC} login`;
export const DOCTOR_COMMAND = `npx -y ${PACKAGE_SPEC} doctor --json`;

export type AppId = "claude-desktop" | "claude-code" | "cursor" | "codex";
export type Outcome = "added" | "current" | "replaced" | "different_left" | "failed";

export interface AppResult {
  app: string;
  outcome: Outcome;
  message?: string;
}

export interface SetupResult {
  state: "ready_for_sign_in" | "signed_in" | "no_app";
  apps: AppResult[];
  restart: string[];
  next: { command: string | null; needsHuman: boolean };
}

export type CommandRunner = (command: string, args: string[]) => { status: number | null; stdout: string };

export interface SetupDeps {
  platform: NodeJS.Platform;
  home: string;
  env: NodeJS.ProcessEnv;
  run: CommandRunner;
}

export function serverArgv(platform: NodeJS.Platform = process.platform): string[] {
  const base = ["npx", "-y", PACKAGE_SPEC];
  return platform === "win32" ? ["cmd", "/c", ...base] : base;
}

export function defaultDeps(overrides: Partial<SetupDeps> = {}): SetupDeps {
  const platform = overrides.platform ?? process.platform;
  const env = overrides.env ?? process.env;
  return {
    platform,
    home: os.homedir(),
    env,
    run: (command, args) => {
      const r = spawnSync(command, args, {
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
        env,
        shell: platform === "win32",
      });
      return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
    },
    ...overrides,
  };
}

type Entry = { state: "missing" } | { state: "current" } | { state: "different" };

function classify(entry: unknown, platform: NodeJS.Platform): Entry {
  if (entry === undefined) return { state: "missing" };
  if (entry === null || typeof entry !== "object") return { state: "different" };
  const { command, args } = entry as { command?: unknown; args?: unknown };
  if (typeof command !== "string") return { state: "different" };
  const argv = [command, ...(Array.isArray(args) ? args.map(String) : [])];
  const want = serverArgv(platform);
  return argv.length === want.length && argv.every((part, i) => part === want[i])
    ? { state: "current" }
    : { state: "different" };
}

/** True when an app's `gradescope` entry is exactly what setup writes. */
export function isServerEntry(entry: unknown, platform: NodeJS.Platform): boolean {
  return classify(entry, platform).state === "current";
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listDirs(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

function mtime(file: string): number {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return -1;
  }
}

export function claudeDesktopConfigPath(deps: SetupDeps): string | null {
  const file = "claude_desktop_config.json";
  if (deps.platform === "darwin") return path.join(deps.home, "Library", "Application Support", "Claude", file);
  if (deps.platform === "linux") return path.join(deps.home, ".config", "Claude", file);
  if (deps.platform !== "win32") return null;
  // The Microsoft Store build keeps its data in %LOCALAPPDATA%\Claude-Data\<package> and ignores %APPDATA%\Claude.
  const local = deps.env.LOCALAPPDATA || path.join(deps.home, "AppData", "Local");
  const root = path.join(local, "Claude-Data");
  const newest = listDirs(root)
    .map((name) => ({ name, at: mtime(path.join(root, name, file)) }))
    .filter((p) => p.at >= 0)
    .sort((a, b) => b.at - a.at)[0];
  if (newest) return path.join(root, newest.name, file);
  return path.join(deps.env.APPDATA || path.join(deps.home, "AppData", "Roaming"), "Claude", file);
}

export function cursorConfigPath(deps: SetupDeps): string {
  return path.join(deps.home, ".cursor", "mcp.json");
}

/** Where Claude Code keeps user-scope MCP servers. */
export function claudeCodeConfigPath(deps: SetupDeps): string {
  return path.join(deps.env.CLAUDE_CONFIG_DIR || deps.home, ".claude.json");
}

interface Target {
  app: string;
  detected: boolean;
  inspect(): Entry;
  write(replace: boolean): void;
}

function fileTarget(app: string, configPath: string, detected: boolean, deps: SetupDeps): Target {
  const read = (): Record<string, unknown> | "missing" | "invalid" => {
    let text: string;
    try {
      text = fs.readFileSync(configPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return "missing";
      throw err;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return isObject(parsed) ? parsed : "invalid";
    } catch {
      return "invalid";
    }
  };
  return {
    app,
    detected,
    inspect() {
      const config = read();
      if (config === "invalid") throw new Error(`${configPath} is not valid JSON, so it was left untouched`);
      if (config === "missing") return { state: "missing" };
      const servers = config.mcpServers;
      return classify(isObject(servers) ? servers.gradescope : undefined, deps.platform);
    },
    write() {
      const existing = read();
      if (existing === "invalid") throw new Error(`${configPath} is not valid JSON, so it was left untouched`);
      const config = existing === "missing" ? {} : existing;
      const servers = isObject(config.mcpServers) ? config.mcpServers : {};
      const [command, ...args] = serverArgv(deps.platform);
      servers.gradescope = { command, args };
      config.mcpServers = servers;
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      const staged = `${configPath}.tmp-${randomBytes(6).toString("hex")}`;
      const mode = mtime(configPath) >= 0 ? fs.statSync(configPath).mode & 0o777 : 0o644;
      fs.writeFileSync(staged, `${JSON.stringify(config, null, 2)}\n`, { mode });
      fs.renameSync(staged, configPath);
    },
  };
}

function claudeCodeTarget(deps: SetupDeps): Target {
  const argv = serverArgv(deps.platform);
  return {
    app: "Claude Code",
    detected: deps.run("claude", ["--version"]).status === 0,
    inspect() {
      // `claude mcp get` also answers for project-scope entries, so read the user-scope file directly.
      let config: unknown;
      try {
        config = JSON.parse(fs.readFileSync(claudeCodeConfigPath(deps), "utf8"));
      } catch {
        return { state: "missing" };
      }
      const servers = isObject(config) ? config.mcpServers : undefined;
      return classify(isObject(servers) ? servers.gradescope : undefined, deps.platform);
    },
    write(replace) {
      if (replace && deps.run("claude", ["mcp", "remove", "--scope", "user", "gradescope"]).status !== 0) {
        throw new Error("`claude mcp remove` failed");
      }
      if (deps.run("claude", ["mcp", "add", "--scope", "user", "gradescope", "--", ...argv]).status !== 0) {
        throw new Error("`claude mcp add` failed");
      }
    },
  };
}

function codexTarget(deps: SetupDeps): Target {
  const argv = serverArgv(deps.platform);
  return {
    app: "Codex",
    detected: deps.run("codex", ["--version"]).status === 0,
    inspect() {
      const r = deps.run("codex", ["mcp", "get", "gradescope", "--json"]);
      if (r.status !== 0) return { state: "missing" };
      try {
        const parsed = JSON.parse(r.stdout) as { transport?: unknown };
        return classify(parsed.transport ?? null, deps.platform);
      } catch {
        return { state: "different" };
      }
    },
    write(replace) {
      if (replace && deps.run("codex", ["mcp", "remove", "gradescope"]).status !== 0) {
        throw new Error("`codex mcp remove` failed");
      }
      if (deps.run("codex", ["mcp", "add", "gradescope", "--", ...argv]).status !== 0) {
        throw new Error("`codex mcp add` failed");
      }
    },
  };
}

export function detectApps(deps: SetupDeps): Target[] {
  const targets: Target[] = [];
  const desktop = claudeDesktopConfigPath(deps);
  if (desktop) targets.push(fileTarget("Claude Desktop", desktop, fs.existsSync(path.dirname(desktop)), deps));
  const cursor = cursorConfigPath(deps);
  targets.push(fileTarget("Cursor", cursor, fs.existsSync(path.dirname(cursor)), deps));
  targets.push(claudeCodeTarget(deps), codexTarget(deps));
  return targets.filter((t) => t.detected);
}

export async function runSetup(
  opts: { replace?: boolean; email?: string } = {},
  overrides: Partial<SetupDeps> = {}
): Promise<SetupResult> {
  const deps = defaultDeps(overrides);
  const apps: AppResult[] = detectApps(deps).map((target): AppResult => {
    try {
      const existing = target.inspect();
      if (existing.state === "current") return { app: target.app, outcome: "current" };
      if (existing.state === "different" && !opts.replace) return { app: target.app, outcome: "different_left" };
      target.write(existing.state !== "missing");
      return { app: target.app, outcome: existing.state === "missing" ? "added" : "replaced" };
    } catch (err) {
      return { app: target.app, outcome: "failed", message: err instanceof Error ? err.message : String(err) };
    }
  });
  const restart = apps.filter((a) => a.outcome === "added" || a.outcome === "replaced").map((a) => a.app);

  if (apps.length === 0) {
    return { state: "no_app", apps, restart, next: { command: null, needsHuman: false } };
  }
  const saved = await resolveCredentials().catch(() => null);
  if (saved) return { state: "signed_in", apps, restart, next: { command: DOCTOR_COMMAND, needsHuman: false } };
  const email = opts.email?.trim();
  const command = email ? `${LOGIN_COMMAND} --email ${email}` : LOGIN_COMMAND;
  return { state: "ready_for_sign_in", apps, restart, next: { command, needsHuman: true } };
}

export function formatSetup(result: SetupResult): string {
  const lines = result.apps.map((a) => `  ${a.app}: ${a.outcome.replace("_", " ")}${a.message ? ` (${a.message})` : ""}`);
  if (result.state === "no_app") {
    lines.push("  No supported AI app found. Add the command `npx -y gradescope-mcp@latest` to your app's MCP settings.");
  } else if (result.restart.length > 0) {
    lines.push(`  Restart ${result.restart.join(", ")} to load the server.`);
  }
  if (result.next.command) lines.push(`  Next: ${result.next.command}`);
  return `${lines.join("\n")}\n`;
}
