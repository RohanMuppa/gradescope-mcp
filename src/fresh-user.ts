/**
 * `gradescope-mcp fresh-user`: for maintainers. Set aside this computer's Gradescope MCP setup (each app's
 * `gradescope` entry and the saved login) so the new-user install can be tried from scratch, then put it
 * back exactly. It never signs out, because `/logout` ends every session of the account, and it never
 * makes a network request.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { configDir, credentialsPath, envCredentials } from "./auth/credentials.js";
import {
  claudeCodeConfigPath,
  claudeDesktopConfigPath,
  cursorConfigPath,
  isObject,
  isServerEntry,
  PACKAGE_SPEC,
  type SetupDeps,
} from "./setup.js";

const SERVER = "gradescope";
const PREFIX = "Gradescope MCP: ";
const COMMAND = `npx -y ${PACKAGE_SPEC} fresh-user`;

export type Mode = "full" | "sign-in-only";
type JsonApp = "Claude Desktop" | "Cursor";
const JSON_APPS: readonly JsonApp[] = ["Claude Desktop", "Cursor"];

/** The part of a Codex server that `codex mcp add` can write back. */
export interface CodexEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export type Item =
  | { kind: "json-config"; app: JsonApp; file: string; entry: unknown }
  | { kind: "claude-code"; entry: unknown }
  | { kind: "codex"; entry: CodexEntry }
  | { kind: "credentials"; original: string; stored: string };

export interface Manifest {
  version: 1;
  createdAt: string;
  mode: Mode;
  items: Item[];
}

/**
 * Variables that only a shell run by an AI agent (or CI) sets. Reset and restore refuse to run when one
 * is set, because an agent must not take apart a person's setup. `CURSOR_TRACE_ID` and `TERM_PROGRAM` are
 * left out on purpose: a person's own terminal inside Cursor or VS Code has them too.
 */
export const AGENT_ENV_VARS: ReadonlyArray<readonly [name: string, tool: string]> = [
  ["AI_AGENT", "generic marker, set by Claude Code, OpenCode, Copilot in VS Code and others"],
  ["AGENT", "generic marker, set by Amp, Goose and Crush"],
  ["CLAUDECODE", "Claude Code"],
  ["CLAUDE_CODE_ENTRYPOINT", "Claude Code"],
  ["CODEX_SANDBOX", "OpenAI Codex CLI (macOS seatbelt sandbox)"],
  ["CODEX_SANDBOX_NETWORK_DISABLED", "OpenAI Codex CLI"],
  ["CODEX_THREAD_ID", "OpenAI Codex CLI"],
  ["CODEX_CI", "OpenAI Codex CLI"],
  ["CURSOR_AGENT", "Cursor agent (IDE and CLI)"],
  ["GEMINI_CLI", "Gemini CLI"],
  ["QWEN_CODE", "Qwen Code"],
  ["CLINE_ACTIVE", "Cline"],
  ["ROO_ACTIVE", "Roo Code"],
  ["WINDSURF_CASCADE_TERMINAL", "Windsurf Cascade"],
  ["COPILOT_AGENT", "GitHub Copilot agent mode in VS Code"],
  ["COPILOT_CLI", "GitHub Copilot CLI"],
  ["COPILOT_AGENT_SESSION_ID", "GitHub Copilot coding agent"],
  ["AMP_CURRENT_THREAD_ID", "Amp"],
  ["GOOSE_TERMINAL", "Goose"],
  ["OPENCODE", "OpenCode"],
  ["KILO", "Kilo Code"],
  ["AUGMENT_AGENT", "Augment (Auggie)"],
  ["CRUSH", "Crush"],
  ["PI_CODING_AGENT", "Pi"],
  ["TRAE_AI_SHELL_ID", "Trae"],
  ["KIRO_AGENT_PATH", "Kiro CLI"],
  ["ANTIGRAVITY_AGENT", "Google Antigravity"],
  ["JUNIE_SHIM_PATH", "JetBrains Junie"],
];

const isSet = (value: string | undefined) => !!value && !/^(0|false)$/i.test(value.trim());

/** Why this shell must not run reset or restore, or null when nothing says it is an agent's or CI's. */
export function automatedShell(env: NodeJS.ProcessEnv): string | null {
  if (isSet(env.CI)) return "CI is set";
  const hit = AGENT_ENV_VARS.find(([name]) => isSet(env[name]));
  return hit ? `${hit[0]} is set, so this looks like an AI agent's shell (${hit[1]})` : null;
}

export function snapshotDir(env: NodeJS.ProcessEnv): string {
  return path.join(path.dirname(configDir(env)), "gradescope-mcp-fresh-user");
}

class FreshUserError extends Error {}

type JsonFile = { state: "missing" } | { state: "invalid" } | { state: "ok"; config: Record<string, unknown> };

function readJsonFile(file: string): JsonFile {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    throw err;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? { state: "ok", config: parsed } : { state: "invalid" };
  } catch {
    return { state: "invalid" };
  }
}

function serverEntry(file: JsonFile): unknown {
  return file.state === "ok" && isObject(file.config.mcpServers) ? file.config.mcpServers[SERVER] : undefined;
}

/** Temp file and rename, keeping the file's mode. A symlinked config keeps its link. */
function writeFileAtomic(file: string, text: string, newFileMode: number): void {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : newFileMode;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staged = `${target}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(staged, text, { mode });
    fs.chmodSync(staged, mode);
    fs.renameSync(staged, target);
  } catch (err) {
    fs.rmSync(staged, { force: true });
    throw err;
  }
}

const writeJson = (file: string, value: unknown, newFileMode = 0o644) =>
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, newFileMode);

/** Rename, or copy and delete when the snapshot is on another disk. Keeps the login file at 0600. */
function moveSecret(from: string, to: string): void {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    fs.copyFileSync(from, to);
    fs.rmSync(from);
  }
  fs.chmodSync(to, 0o600);
}

function setJsonEntry(file: string, entry: unknown | undefined): void {
  const current = readJsonFile(file);
  if (current.state === "invalid") throw new FreshUserError(`${file} is not valid JSON`);
  const config = current.state === "ok" ? current.config : {};
  const servers = isObject(config.mcpServers) ? config.mcpServers : {};
  if (entry === undefined) delete servers[SERVER];
  else servers[SERVER] = entry;
  config.mcpServers = servers;
  writeJson(file, config);
}

const isEmpty = (v: unknown) =>
  v === null || v === undefined || (Array.isArray(v) && v.length === 0) || (isObject(v) && Object.keys(v).length === 0);

/** Parse `codex mcp get --json`. "unsupported" when it holds settings `codex mcp add` cannot write back. */
export function parseCodexEntry(raw: unknown): CodexEntry | "unsupported" {
  if (!isObject(raw) || !isObject(raw.transport)) return "unsupported";
  const { type, command, args, env, ...transportRest } = raw.transport;
  const descriptive = new Set(["name", "enabled", "disabled_reason", "auth_status", "transport"]);
  const rest = Object.entries(raw).filter(([key]) => !descriptive.has(key));
  if (type !== "stdio" || typeof command !== "string" || raw.enabled === false) return "unsupported";
  if (args != null && !(Array.isArray(args) && args.every((a) => typeof a === "string"))) return "unsupported";
  if (env != null && !(isObject(env) && Object.values(env).every((v) => typeof v === "string"))) return "unsupported";
  if (!Object.values(transportRest).every(isEmpty) || !rest.every(([, v]) => isEmpty(v))) return "unsupported";
  return { command, args: (args as string[] | null) ?? [], env: (env as Record<string, string> | null) ?? {} };
}

type CodexState = { state: "none" } | { state: "unsupported" } | { state: "found"; entry: CodexEntry };

function readCodex(deps: SetupDeps): CodexState {
  const r = deps.run("codex", ["mcp", "get", SERVER, "--json"]);
  if (r.status !== 0) return { state: "none" };
  let raw: unknown;
  try {
    raw = JSON.parse(r.stdout);
  } catch {
    return { state: "none" };
  }
  const entry = parseCodexEntry(raw);
  return entry === "unsupported" ? { state: "unsupported" } : { state: "found", entry };
}

function run(deps: SetupDeps, command: string, args: string[]): void {
  if (deps.run(command, args).status !== 0) throw new FreshUserError(`\`${command} ${args.slice(0, 2).join(" ")}\` failed`);
}

const quoteForShell = (deps: SetupDeps, arg: string) =>
  deps.platform === "win32" ? `"${arg.replace(/"/g, '\\"')}"` : arg;

type RestorePlan =
  | { state: "already"; line: string }
  | { state: "blocked"; line: string }
  | { state: "put"; plan: string; done: string; apply: () => void };

/** One rule for every app: put the original back when the entry is gone or is the one setup adds. */
function decide(app: string, current: unknown, original: unknown, platform: NodeJS.Platform, put: () => void): RestorePlan {
  if (current !== undefined && isDeepStrictEqual(current, original)) {
    return { state: "already", line: `${app} already has the original ${SERVER} entry.` };
  }
  if (current === undefined) {
    return { state: "put", plan: `put back the ${SERVER} entry in ${app}`, done: `Put back the ${SERVER} entry in ${app}.`, apply: put };
  }
  if (isServerEntry(current, platform)) {
    return {
      state: "put",
      plan: `replace the entry setup added in ${app} with the original`,
      done: `Replaced the entry setup added in ${app} with the original.`,
      apply: put,
    };
  }
  return {
    state: "blocked",
    line: `${app} has a different ${SERVER} entry now, so it was kept. The original stays in the snapshot.`,
  };
}

interface Handler<I extends Item> {
  what(item: I): string;
  aside(item: I): { plan: string; done: string };
  remove(item: I, deps: SetupDeps): void;
  restore(item: I, deps: SetupDeps): RestorePlan;
}

const entryFrom = (app: string) => `the ${SERVER} entry from ${app}`;
const removeEntryText = (app: string) => ({ plan: `remove ${entryFrom(app)}`, done: `Removed ${entryFrom(app)}.` });

function freeBakPath(file: string): string {
  for (let i = 0; ; i++) {
    const candidate = i === 0 ? `${file}.bak` : `${file}.bak.${i}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
}

const HANDLERS: { [K in Item["kind"]]: Handler<Extract<Item, { kind: K }>> } = {
  "json-config": {
    what: (item) => entryFrom(item.app),
    aside: (item) => removeEntryText(item.app),
    remove: (item) => setJsonEntry(item.file, undefined),
    restore(item, deps) {
      const file = readJsonFile(item.file);
      if (file.state === "invalid") {
        return { state: "blocked", line: `${item.file} is not valid JSON now, so ${item.app} was left untouched.` };
      }
      return decide(item.app, serverEntry(file), item.entry, deps.platform, () => setJsonEntry(item.file, item.entry));
    },
  },
  "claude-code": {
    what: () => entryFrom("Claude Code"),
    aside: () => removeEntryText("Claude Code"),
    remove: (_item, deps) => run(deps, "claude", ["mcp", "remove", "--scope", "user", SERVER]),
    restore(item, deps) {
      // `~/.claude.json` is only ever read here. Claude Code rewrites it while running, so its own CLI writes.
      const current = serverEntry(readJsonFile(claudeCodeConfigPath(deps)));
      return decide("Claude Code", current, item.entry, deps.platform, () => {
        if (current !== undefined) run(deps, "claude", ["mcp", "remove", "--scope", "user", SERVER]);
        const json = quoteForShell(deps, JSON.stringify(item.entry));
        run(deps, "claude", ["mcp", "add-json", "--scope", "user", SERVER, json]);
      });
    },
  },
  codex: {
    what: () => entryFrom("Codex"),
    aside: () => removeEntryText("Codex"),
    remove: (_item, deps) => run(deps, "codex", ["mcp", "remove", SERVER]),
    restore(item, deps) {
      const now = readCodex(deps);
      if (now.state === "unsupported") {
        return { state: "blocked", line: `Codex has a different ${SERVER} entry now, so it was kept. The original stays in the snapshot.` };
      }
      const current = now.state === "found" ? now.entry : undefined;
      return decide("Codex", current, item.entry, deps.platform, () => {
        if (current !== undefined) run(deps, "codex", ["mcp", "remove", SERVER]);
        const env = Object.entries(item.entry.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
        run(deps, "codex", ["mcp", "add", SERVER, ...env, "--", item.entry.command, ...item.entry.args]);
      });
    },
  },
  credentials: {
    what: () => "the saved login",
    aside: (item) => ({
      plan: `move the saved login into ${path.dirname(item.stored)} (you stay signed in on Gradescope)`,
      done: "Moved the saved login aside. No Gradescope session was ended.",
    }),
    remove(item) {
      moveSecret(item.original, item.stored);
    },
    restore(item) {
      if (!fs.existsSync(item.stored)) return { state: "already", line: "The saved login is already in place." };
      if (!fs.existsSync(item.original)) {
        return {
          state: "put",
          plan: `move the saved login back to ${item.original}`,
          done: "Put back the saved login.",
          apply: () => {
            fs.mkdirSync(path.dirname(item.original), { recursive: true, mode: 0o700 });
            moveSecret(item.stored, item.original);
          },
        };
      }
      const bak = freeBakPath(item.original);
      return {
        state: "put",
        plan: `keep the login saved since the reset and put the old one at ${bak}`,
        done: `A new login was saved since the reset, so it was kept. The old one is at ${bak}.`,
        apply: () => moveSecret(item.stored, bak),
      };
    },
  },
};

function handler<I extends Item>(item: I): Handler<I> {
  return HANDLERS[item.kind] as unknown as Handler<I>;
}

function parseItem(raw: unknown): Item {
  if (!isObject(raw)) throw new FreshUserError("an item is not an object");
  const str = (v: unknown) => typeof v === "string";
  switch (raw.kind) {
    case "json-config":
      if (JSON_APPS.includes(raw.app as JsonApp) && str(raw.file) && "entry" in raw) return raw as Item;
      break;
    case "claude-code":
      if ("entry" in raw) return raw as Item;
      break;
    case "codex": {
      const e = raw.entry;
      if (isObject(e) && str(e.command) && Array.isArray(e.args) && e.args.every(str) && isObject(e.env)) return raw as Item;
      break;
    }
    case "credentials":
      if (str(raw.original) && str(raw.stored)) return raw as Item;
      break;
  }
  throw new FreshUserError(`an item of kind ${JSON.stringify(raw.kind)} is not understood`);
}

export function parseManifest(raw: unknown): Manifest {
  if (!isObject(raw)) throw new FreshUserError("it is not a JSON object");
  if (raw.version !== 1) throw new FreshUserError(`version ${JSON.stringify(raw.version)} is not one this gradescope-mcp knows`);
  if (raw.mode !== "full" && raw.mode !== "sign-in-only") throw new FreshUserError("its mode is not understood");
  if (typeof raw.createdAt !== "string" || !Array.isArray(raw.items)) throw new FreshUserError("it is missing fields");
  return { version: 1, createdAt: raw.createdAt, mode: raw.mode, items: raw.items.map(parseItem) };
}

function readManifest(dir: string): Manifest | null {
  const file = path.join(dir, "manifest.json");
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return parseManifest(JSON.parse(text));
  } catch (err) {
    throw new FreshUserError(`${file} could not be read (${errorText(err)}). Fix it or move ${dir} away by hand.`);
  }
}

const writeManifest = (dir: string, manifest: Manifest) => writeJson(path.join(dir, "manifest.json"), manifest, 0o600);

function discover(mode: Mode, deps: SetupDeps, dir: string): { items: Item[]; notes: string[] } {
  const items: Item[] = [];
  const notes: string[] = [];
  if (mode === "full") {
    const jsonApps: Array<{ app: JsonApp; file: string | null }> = [
      { app: "Claude Desktop", file: claudeDesktopConfigPath(deps) },
      { app: "Cursor", file: cursorConfigPath(deps) },
    ];
    for (const { app, file } of jsonApps) {
      if (!file) continue;
      const config = readJsonFile(file);
      if (config.state === "invalid") notes.push(`${file} is not valid JSON, so ${app} is left untouched.`);
      const entry = serverEntry(config);
      if (entry !== undefined) items.push({ kind: "json-config", app, file, entry });
    }
    const claudeEntry = serverEntry(readJsonFile(claudeCodeConfigPath(deps)));
    if (claudeEntry !== undefined) {
      if (deps.run("claude", ["--version"]).status === 0) items.push({ kind: "claude-code", entry: claudeEntry });
      else notes.push(`Claude Code has a ${SERVER} entry, but the claude command did not run, so it is left in place.`);
    }
    const codex = readCodex(deps);
    if (codex.state === "found") items.push({ kind: "codex", entry: codex.entry });
    if (codex.state === "unsupported") {
      notes.push(`Codex's ${SERVER} entry has settings \`codex mcp add\` cannot put back, so it is left in place.`);
    }
  }
  const original = credentialsPath(deps.env);
  if (fs.existsSync(original)) items.push({ kind: "credentials", original, stored: path.join(dir, "credentials.json") });
  if (envCredentials(deps.env)) {
    notes.push("GRADESCOPE_EMAIL and GRADESCOPE_PASSWORD are set in this shell, so you still count as signed in here.");
  }
  return { items, notes };
}

export interface FreshUserOptions {
  action: "reset" | "restore" | "status" | "help";
  signInOnly: boolean;
  dryRun: boolean;
  adoptBak: boolean;
  yesIAmHuman: boolean;
}

export interface FreshUserIO {
  deps: SetupDeps;
  out: (text: string) => void;
  err: (text: string) => void;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  prompt: (question: string) => Promise<string>;
}

const HELP = [
  "fresh-user is for maintainers: try the install as a brand-new user, then put everything back.",
  "  fresh-user                 remove the gradescope entry from each AI app and move the saved login aside",
  "  fresh-user --sign-in-only  move only the saved login aside",
  "  fresh-user --restore       put back exactly what was set aside",
  "  fresh-user --status        show what is set aside",
  "  --dry-run                  with reset or restore: show what would happen, change nothing",
  "  --restore --adopt-bak      put back a hand-made credentials.json.bak",
  "  --yes-i-am-human           skip the typed confirmation (a terminal is still required)",
  "It never signs out of Gradescope. Reset and restore run only in a person's own terminal, not in CI or an AI agent.",
];

export function parseFreshUserArgs(args: string[]): FreshUserOptions | string {
  const known = ["--restore", "--status", "--dry-run", "--sign-in-only", "--adopt-bak", "--yes-i-am-human", "--help", "-h"];
  const unknown = args.find((a) => !known.includes(a));
  if (unknown) return `Unknown option: ${unknown}.`;
  const has = (flag: string) => args.includes(flag);
  if (has("--help") || has("-h")) return { action: "help", signInOnly: false, dryRun: false, adoptBak: false, yesIAmHuman: false };
  if (has("--restore") && has("--status")) return "Use --restore or --status, not both.";
  if (has("--sign-in-only") && (has("--restore") || has("--status"))) return "--sign-in-only goes with a reset only.";
  if (has("--adopt-bak") && !has("--restore")) return "--adopt-bak goes with --restore.";
  return {
    action: has("--status") ? "status" : has("--restore") ? "restore" : "reset",
    signInOnly: has("--sign-in-only"),
    dryRun: has("--dry-run"),
    adoptBak: has("--adopt-bak"),
    yesIAmHuman: has("--yes-i-am-human"),
  };
}

const say = (io: FreshUserIO, line: string) => io.out(`${PREFIX}${line}\n`);
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Returns an exit code to stop with, or null when a person at a terminal confirmed. */
async function confirm(word: "reset" | "restore", opts: FreshUserOptions, io: FreshUserIO): Promise<number | null> {
  const automated = opts.yesIAmHuman ? null : automatedShell(io.deps.env);
  if (automated) {
    say(io, `Refused: ${automated}. A person should run this in their own terminal. Nothing changed.`);
    return 2;
  }
  if (!io.stdinIsTTY || !io.stdoutIsTTY) {
    say(io, "Refused: this needs a person at a terminal, and there is none. Run it in your own terminal. Nothing changed.");
    return 2;
  }
  if (opts.yesIAmHuman) return null;
  const answer = await io.prompt(`${PREFIX}Type ${word} to continue (anything else cancels): `);
  if (answer.trim() !== word) {
    say(io, "Cancelled. Nothing changed.");
    return 2;
  }
  return null;
}

function printPlan(io: FreshUserIO, dryRun: boolean, steps: string[]): void {
  say(io, dryRun ? "Dry run, nothing changed. fresh-user would:" : "fresh-user will:");
  for (const step of steps) say(io, `  ${step}`);
}

async function reset(opts: FreshUserOptions, io: FreshUserIO): Promise<number> {
  const dir = snapshotDir(io.deps.env);
  if (readManifest(dir)) {
    say(io, `Already set aside in ${dir}. Run --restore first.`);
    return 2;
  }
  const { items, notes } = discover(opts.signInOnly ? "sign-in-only" : "full", io.deps, dir);
  for (const note of notes) say(io, note);
  if (items.length === 0) {
    say(io, `Nothing to set aside: no ${SERVER} entry and no saved login found.`);
    return 0;
  }
  printPlan(io, opts.dryRun, items.map((item) => handler(item).aside(item).plan));
  if (opts.dryRun) return 0;
  const stop = await confirm("reset", opts, io);
  if (stop !== null) return stop;

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  writeManifest(dir, { version: 1, createdAt: new Date().toISOString(), mode: opts.signInOnly ? "sign-in-only" : "full", items });
  let code = 0;
  for (const item of items) {
    const h = handler(item);
    const text = h.aside(item);
    try {
      h.remove(item, io.deps);
      say(io, text.done);
    } catch (err) {
      code = 1;
      say(io, `Could not ${text.plan} (${errorText(err)}).`);
    }
  }
  say(io, `Set aside in ${dir}. Restart your AI apps, then install as a new user. Undo with: ${COMMAND} --restore`);
  return code;
}

async function restoreLegacyBak(opts: FreshUserOptions, io: FreshUserIO): Promise<number> {
  const original = credentialsPath(io.deps.env);
  const bak = `${original}.bak`;
  if (!fs.existsSync(bak)) {
    say(io, "Nothing set aside, so there is nothing to restore.");
    return 0;
  }
  if (!opts.adoptBak) {
    say(io, `Nothing set aside, but there is a hand-made backup at ${bak}. Put it back with: ${COMMAND} --restore --adopt-bak`);
    return 0;
  }
  if (fs.existsSync(original)) {
    say(io, `Kept both: ${original} is the login in use, and ${bak} stays as it is.`);
    return 0;
  }
  printPlan(io, opts.dryRun, [`rename ${bak} to ${original}`]);
  if (opts.dryRun) return 0;
  const stop = await confirm("restore", opts, io);
  if (stop !== null) return stop;
  moveSecret(bak, original);
  say(io, "Put back the hand-made backup as the saved login.");
  return 0;
}

async function restore(opts: FreshUserOptions, io: FreshUserIO): Promise<number> {
  const dir = snapshotDir(io.deps.env);
  const manifest = readManifest(dir);
  if (!manifest) return restoreLegacyBak(opts, io);
  if (opts.adoptBak) {
    say(io, `A snapshot is set aside in ${dir}, so --adopt-bak does not apply. Run --restore without it first.`);
    return 2;
  }
  const plans = manifest.items.map((item) => ({ item, plan: handler(item).restore(item, io.deps) }));
  for (const { plan } of plans) if (plan.state !== "put") say(io, plan.line);
  const puts = plans.flatMap(({ plan }) => (plan.state === "put" ? [plan] : []));
  if (puts.length > 0) printPlan(io, opts.dryRun, puts.map((p) => p.plan));
  if (opts.dryRun) {
    if (puts.length === 0) say(io, "Dry run: nothing to put back.");
    return 0;
  }
  if (puts.length > 0) {
    const stop = await confirm("restore", opts, io);
    if (stop !== null) return stop;
  }

  const remaining: Item[] = [];
  for (const { item, plan } of plans) {
    if (plan.state === "blocked") remaining.push(item);
    if (plan.state !== "put") continue;
    try {
      plan.apply();
      say(io, plan.done);
    } catch (err) {
      remaining.push(item);
      say(io, `Could not ${plan.plan} (${errorText(err)}).`);
    }
  }
  if (remaining.length === 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    say(io, "Restored everything. Restart your AI apps to load the original setup.");
    return 0;
  }
  writeManifest(dir, { ...manifest, items: remaining });
  say(io, `Not everything was put back. The rest stays in ${dir}; fix the lines above and run --restore again.`);
  return 1;
}

function status(io: FreshUserIO): number {
  const dir = snapshotDir(io.deps.env);
  const manifest = readManifest(dir);
  if (manifest) {
    const what = manifest.mode === "full" ? "apps and login" : "login only";
    say(io, `Set aside since ${manifest.createdAt} (${what}) in ${dir}:`);
    for (const item of manifest.items) say(io, `  ${handler(item).what(item)}`);
    say(io, `Put it back with: ${COMMAND} --restore`);
    return 0;
  }
  say(io, "Nothing set aside.");
  const bak = `${credentialsPath(io.deps.env)}.bak`;
  if (fs.existsSync(bak)) say(io, `There is a hand-made backup at ${bak}. Put it back with: ${COMMAND} --restore --adopt-bak`);
  return 0;
}

export async function runFreshUser(args: string[], io: FreshUserIO): Promise<number> {
  const opts = parseFreshUserArgs(args);
  if (typeof opts === "string") {
    io.err(`${PREFIX}${opts} See: gradescope-mcp fresh-user --help\n`);
    return 2;
  }
  try {
    switch (opts.action) {
      case "help":
        for (const line of HELP) say(io, line);
        return 0;
      case "status":
        return status(io);
      case "restore":
        return await restore(opts, io);
      case "reset":
        return await reset(opts, io);
    }
  } catch (err) {
    if (err instanceof FreshUserError) {
      say(io, err.message);
      return 2;
    }
    throw err;
  }
}
