import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, type CliIO } from "../src/cli.js";
import { AGENT_ENV_VARS, automatedShell, parseCodexEntry, snapshotDir } from "../src/fresh-user.js";
import { useTempConfigDir } from "./helpers/temp-config.js";

const tmp = useTempConfigDir();

const posix = process.platform !== "win32";
const SETUP_ENTRY = { command: "npx", args: ["-y", "gradescope-mcp@latest"] };
const MY_ENTRY = { command: "node", args: ["/work/gradescope-mcp/build/index.js"], env: { DEBUG: "1" } };
const LOGIN = { email: "you@school.edu", password: "hunter2", cookies: {}, savedAt: "2026-01-01T00:00:00.000Z" };

let home: string;
let bin: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "gs-fresh-"));
  bin = join(home, "bin");
  mkdirSync(bin);
  mkdirSync(join(home, "claude-dir"));
  if (posix) symlinkSync(process.execPath, join(bin, "node"));
  // Built from scratch, so the CLAUDECODE / AI_AGENT of the agent shell running these tests never leak in.
  env = {
    PATH: bin,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, "claude-dir"),
    GRADESCOPE_MCP_CONFIG_DIR: tmp.dir(),
  };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const desktopPath = () => join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
const cursorPath = () => join(home, ".cursor", "mcp.json");
const claudeJsonPath = () => join(home, "claude-dir", ".claude.json");
const credsPath = () => join(tmp.dir(), "credentials.json");
const snapshot = () => snapshotDir(env);
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const mode = (file: string) => statSync(file).mode & 0o777;

function writeJsonFile(file: string, value: unknown, fileMode = 0o644) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2), { mode: fileMode });
  chmodSync(file, fileMode);
}

function saveLogin(login: object = LOGIN) {
  mkdirSync(tmp.dir(), { recursive: true, mode: 0o700 });
  writeFileSync(credsPath(), JSON.stringify(login), { mode: 0o600 });
}

interface RunOptions {
  tty?: boolean;
  extraEnv?: NodeJS.ProcessEnv;
  answer?: string;
}

async function freshUser(args: string[] = [], opts: RunOptions = {}) {
  const tty = opts.tty ?? true;
  const out: string[] = [];
  const prompts: string[] = [];
  const io: CliIO = {
    stdin: Object.assign(Readable.from([""]), { isTTY: tty }),
    stdout: { write: (s) => out.push(s), isTTY: tty },
    stderr: { write: (s) => out.push(s) },
    promptLine: async (question) => {
      prompts.push(question);
      return opts.answer ?? (args.includes("--restore") ? "restore" : "reset");
    },
    setupDeps: {
      platform: "darwin",
      home,
      env: { ...env, ...opts.extraEnv },
      ...(posix ? {} : { run: () => ({ status: 1, stdout: "" }) }),
    },
  };
  const code = await runCli(["fresh-user", ...args], io);
  return { code, out: out.join(""), prompts };
}

/** Stand-ins for the `claude` and `codex` CLIs that keep their state in a JSON file under the temp home. */
function fakeCli(name: "claude" | "codex") {
  const log = join(home, `${name}.log`);
  const store = name === "claude" ? claudeJsonPath() : join(home, "codex.json");
  const failFlag = join(home, `${name}.fail`);
  const claude = `
const c = read();
const rest = a.slice(2).filter((x, i, all) => x !== "--scope" && all[i - 1] !== "--scope");
if (a[1] === "remove") { if (!c.mcpServers || !c.mcpServers[rest[0]]) process.exit(1); delete c.mcpServers[rest[0]]; write(c); }
else if (a[1] === "add-json") { c.mcpServers = { ...c.mcpServers, [rest[0]]: JSON.parse(rest[1]) }; write(c); }
else process.exit(2);`;
  const codex = `
const c = read(); c.servers = c.servers || {};
if (a[1] === "get") { const s = c.servers[a[2]]; if (!s) process.exit(1); console.log(JSON.stringify(s)); }
else if (a[1] === "remove") { if (!c.servers[a[2]]) process.exit(1); delete c.servers[a[2]]; write(c); }
else if (a[1] === "add") {
  const sep = a.indexOf("--"); const envPairs = {};
  for (let i = 3; i < sep; i += 2) { const [k, v] = a[i + 1].split("="); envPairs[k] = v; }
  const [command, ...args] = a.slice(sep + 1);
  c.servers[a[2]] = { name: a[2], enabled: true, disabled_reason: null,
    transport: { type: "stdio", command, args, env: Object.keys(envPairs).length ? envPairs : null, env_vars: [], cwd: null },
    enabled_tools: null, disabled_tools: null, startup_timeout_sec: null, tool_timeout_sec: null };
  write(c);
} else process.exit(2);`;
  const script = `#!/usr/bin/env node
const fs = require("fs");
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
const read = () => { try { return JSON.parse(fs.readFileSync(${JSON.stringify(store)}, "utf8")); } catch { return {}; } };
const write = (c) => fs.writeFileSync(${JSON.stringify(store)}, JSON.stringify(c, null, 2));
if (a[0] === "--version") { console.log("1.0.0"); process.exit(0); }
if (a[0] !== "mcp") process.exit(2);
if (fs.existsSync(${JSON.stringify(failFlag)}) && a[1] !== "get") process.exit(1);
${name === "claude" ? claude : codex}
`;
  writeFileSync(join(bin, name), script);
  chmodSync(join(bin, name), 0o755);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    failNext: (on: boolean) => (on ? writeFileSync(failFlag, "") : rmSync(failFlag, { force: true })),
  };
}

function codexStore(servers: Record<string, unknown>) {
  writeJsonFile(join(home, "codex.json"), { servers });
}

const codexGet = (entry: { command: string; args: string[]; env?: Record<string, string> }) => ({
  name: "gradescope",
  enabled: true,
  disabled_reason: null,
  transport: { type: "stdio", command: entry.command, args: entry.args, env: entry.env ?? null, env_vars: [], cwd: null },
  enabled_tools: null,
  disabled_tools: null,
  startup_timeout_sec: null,
  tool_timeout_sec: null,
});

describe("fresh-user guards", () => {
  beforeEach(() => {
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    saveLogin();
  });

  const untouched = () => {
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
    expect(existsSync(credsPath())).toBe(true);
    expect(existsSync(snapshot())).toBe(false);
  };

  it("refuses without a terminal", async () => {
    const r = await freshUser([], { tty: false });
    expect(r.code).toBe(2);
    expect(r.out).toContain("needs a person at a terminal");
    expect(r.prompts).toEqual([]);
    untouched();
  });

  it("refuses in CI, but CI=false or CI=0 does not count", async () => {
    const r = await freshUser([], { extraEnv: { CI: "true" } });
    expect(r.code).toBe(2);
    expect(r.out).toContain("CI is set");
    untouched();
    expect(automatedShell({ CI: "false" })).toBeNull();
    expect(automatedShell({ CI: "0" })).toBeNull();
  });

  it.each(AGENT_ENV_VARS.map(([name]) => name))("refuses when %s is set", async (name) => {
    expect(automatedShell({ [name]: "1" })).toContain(name);
    const r = await freshUser(["--restore"], { extraEnv: { [name]: "1" } });
    expect(r.code).toBe(0);
    const reset = await freshUser([], { extraEnv: { [name]: "1" } });
    expect(reset.code).toBe(2);
    expect(reset.out).toContain(`${name} is set`);
    expect(reset.out).toContain("A person should run this in their own terminal");
    untouched();
  });

  it("does not treat a person's own IDE terminal as an agent", () => {
    expect(automatedShell({ CURSOR_TRACE_ID: "abc", TERM_PROGRAM: "vscode", AGENT: "0" })).toBeNull();
  });

  it("cancels on any word but the right one", async () => {
    const r = await freshUser([], { answer: "yes" });
    expect(r.code).toBe(2);
    expect(r.prompts).toEqual(["Gradescope MCP: Type reset to continue (anything else cancels): "]);
    expect(r.out).toContain("Cancelled. Nothing changed.");
    untouched();
  });

  it("--yes-i-am-human skips the agent check and the typed word, but still needs a terminal", async () => {
    const noTty = await freshUser(["--yes-i-am-human"], { tty: false, extraEnv: { CLAUDECODE: "1" } });
    expect(noTty.code).toBe(2);
    untouched();
    const r = await freshUser(["--yes-i-am-human"], { extraEnv: { CLAUDECODE: "1" } });
    expect(r.code).toBe(0);
    expect(r.prompts).toEqual([]);
    expect(readJson(cursorPath()).mcpServers.gradescope).toBeUndefined();
  });

  it("allows --status, --dry-run and --help under an agent shell with no terminal, changing nothing", async () => {
    const agent = { tty: false, extraEnv: { CLAUDECODE: "1", AI_AGENT: "claude-code", CI: "1" } };
    for (const args of [["--status"], ["--dry-run"], ["--help"]]) {
      const r = await freshUser(args, agent);
      expect(r.code).toBe(0);
      untouched();
    }
    const dry = await freshUser(["--dry-run"], agent);
    expect(dry.out).toContain("Dry run, nothing changed. fresh-user would:");
    expect(dry.out).toContain("remove the gradescope entry from Cursor");
  });

  it("starts every printed line with the project name", async () => {
    const outputs = [
      (await freshUser(["--help"])).out,
      (await freshUser(["--dry-run"])).out,
      (await freshUser([])).out,
      (await freshUser(["--status"])).out,
      (await freshUser(["--restore"])).out,
      (await freshUser(["--bogus"])).out,
    ];
    for (const line of outputs.join("").trimEnd().split("\n")) expect(line).toMatch(/^Gradescope MCP: /);
  });

  it("rejects options that do not go together", async () => {
    expect((await freshUser(["--adopt-bak"])).code).toBe(2);
    expect((await freshUser(["--restore", "--status"])).code).toBe(2);
    expect((await freshUser(["--restore", "--sign-in-only"])).code).toBe(2);
    untouched();
  });
});

describe("fresh-user reset and restore", () => {
  it("round-trips Claude Desktop and Cursor exactly, keeping other keys and file modes", async () => {
    const desktop = { theme: "dark", mcpServers: { other: { command: "x" }, gradescope: MY_ENTRY } };
    const cursor = { mcpServers: { gradescope: SETUP_ENTRY, more: { command: "y", args: ["1"] } }, extra: [1, 2] };
    writeJsonFile(desktopPath(), desktop, 0o640);
    writeJsonFile(cursorPath(), cursor, 0o600);
    saveLogin();

    const reset = await freshUser();
    expect(reset.code).toBe(0);
    expect(readJson(desktopPath())).toEqual({ theme: "dark", mcpServers: { other: { command: "x" } } });
    expect(readJson(cursorPath())).toEqual({ mcpServers: { more: { command: "y", args: ["1"] } }, extra: [1, 2] });
    expect(existsSync(credsPath())).toBe(false);
    expect(reset.out).toContain("No Gradescope session was ended.");

    const status = await freshUser(["--status"]);
    expect(status.out).toContain("the gradescope entry from Claude Desktop");
    expect(status.out).toContain("the saved login");

    const restore = await freshUser(["--restore"]);
    expect(restore.code).toBe(0);
    expect(restore.prompts).toEqual(["Gradescope MCP: Type restore to continue (anything else cancels): "]);
    expect(readJson(desktopPath())).toEqual(desktop);
    expect(readJson(cursorPath())).toEqual(cursor);
    expect(readJson(credsPath())).toEqual(LOGIN);
    expect(existsSync(snapshot())).toBe(false);
    if (posix) {
      expect(mode(desktopPath())).toBe(0o640);
      expect(mode(cursorPath())).toBe(0o600);
      expect(mode(credsPath())).toBe(0o600);
    }
  });

  it.runIf(posix)("keeps the snapshot folder at 0700 and the login in it at 0600", async () => {
    saveLogin();
    expect((await freshUser()).code).toBe(0);
    expect(mode(snapshot())).toBe(0o700);
    expect(mode(join(snapshot(), "credentials.json"))).toBe(0o600);
    expect(mode(join(snapshot(), "manifest.json"))).toBe(0o600);
  });

  it("with --sign-in-only sets aside only the login", async () => {
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    saveLogin();
    expect((await freshUser(["--sign-in-only"])).code).toBe(0);
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
    expect(existsSync(credsPath())).toBe(false);
    expect((await freshUser(["--status"])).out).toContain("(login only)");
    expect((await freshUser(["--restore"])).code).toBe(0);
    expect(readJson(credsPath())).toEqual(LOGIN);
  });

  it("refuses a second reset while something is set aside", async () => {
    saveLogin();
    expect((await freshUser()).code).toBe(0);
    saveLogin({ ...LOGIN, email: "jdoe@school.edu" });
    const second = await freshUser();
    expect(second.code).toBe(2);
    expect(second.out).toContain("Run --restore first.");
    expect(readJson(credsPath()).email).toBe("jdoe@school.edu");
  });

  it("is idempotent: restore with nothing set aside, or twice, prints one line and exits 0", async () => {
    const none = await freshUser(["--restore"]);
    expect(none).toMatchObject({ code: 0, out: "Gradescope MCP: Nothing set aside, so there is nothing to restore.\n" });
    saveLogin();
    await freshUser();
    expect((await freshUser(["--restore"])).code).toBe(0);
    const again = await freshUser(["--restore"]);
    expect(again).toMatchObject({ code: 0, out: "Gradescope MCP: Nothing set aside, so there is nothing to restore.\n" });
  });

  it("reports nothing to set aside on a machine that already looks new", async () => {
    const r = await freshUser();
    expect(r).toMatchObject({ code: 0, prompts: [] });
    expect(r.out).toContain("Nothing to set aside");
    expect(existsSync(snapshot())).toBe(false);
  });

  it("keeps a login saved during the test and puts the old one next to it as .bak", async () => {
    saveLogin();
    await freshUser();
    const newer = { ...LOGIN, email: "jdoe@school.edu" };
    saveLogin(newer);
    const r = await freshUser(["--restore"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`The old one is at ${credsPath()}.bak.`);
    expect(readJson(credsPath())).toEqual(newer);
    expect(readJson(`${credsPath()}.bak`)).toEqual(LOGIN);
    if (posix) expect(mode(`${credsPath()}.bak`)).toBe(0o600);
    expect(existsSync(snapshot())).toBe(false);
  });

  it("replaces the entry setup added during the test with the original", async () => {
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    await freshUser();
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: SETUP_ENTRY } });
    const r = await freshUser(["--restore"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Replaced the entry setup added in Cursor with the original.");
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
  });

  it("keeps a different entry added by hand, and keeps the snapshot until it is resolved", async () => {
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    saveLogin();
    await freshUser();
    const handMade = { command: "node", args: ["other.js"] };
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: handMade } });

    const r = await freshUser(["--restore"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Cursor has a different gradescope entry now, so it was kept.");
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(handMade);
    expect(readJson(credsPath())).toEqual(LOGIN);
    const status = await freshUser(["--status"]);
    expect(status.out).toContain("the gradescope entry from Cursor");
    expect(status.out).not.toContain("the saved login");

    writeJsonFile(cursorPath(), { mcpServers: {} });
    expect((await freshUser(["--restore"])).code).toBe(0);
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
    expect(existsSync(snapshot())).toBe(false);
  });

  it("leaves a config that is not valid JSON untouched and still handles the rest", async () => {
    mkdirSync(dirname(desktopPath()), { recursive: true });
    writeFileSync(desktopPath(), "{ not json");
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    const r = await freshUser();
    expect(r.code).toBe(0);
    expect(r.out).toContain("is not valid JSON, so Claude Desktop is left untouched.");
    expect(readFileSync(desktopPath(), "utf8")).toBe("{ not json");
    expect(readJson(cursorPath()).mcpServers.gradescope).toBeUndefined();
    expect((await freshUser(["--restore"])).code).toBe(0);
    expect(readFileSync(desktopPath(), "utf8")).toBe("{ not json");
    expect(readJson(cursorPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
  });

  it("changes nothing on a dry run of reset or restore", async () => {
    writeJsonFile(cursorPath(), { mcpServers: { gradescope: MY_ENTRY } });
    saveLogin();
    const before = readFileSync(cursorPath(), "utf8");
    expect((await freshUser(["--dry-run"])).code).toBe(0);
    expect(readFileSync(cursorPath(), "utf8")).toBe(before);
    expect(existsSync(snapshot())).toBe(false);

    await freshUser();
    const dry = await freshUser(["--restore", "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("put back the gradescope entry in Cursor");
    expect(dry.out).toContain(`move the saved login back to ${credsPath()}`);
    expect(existsSync(credsPath())).toBe(false);
    expect(existsSync(snapshot())).toBe(true);
  });

  it("refuses to act on a snapshot it does not understand", async () => {
    mkdirSync(snapshot(), { recursive: true });
    writeFileSync(join(snapshot(), "manifest.json"), JSON.stringify({ version: 2, createdAt: "x", mode: "full", items: [] }));
    for (const args of [[], ["--restore"], ["--status"]]) {
      const r = await freshUser(args);
      expect(r.code).toBe(2);
      expect(r.out).toContain("is not one this gradescope-mcp knows");
    }
    expect(existsSync(join(snapshot(), "manifest.json"))).toBe(true);
  });
});

describe("fresh-user with a hand-made credentials.json.bak", () => {
  const bak = () => `${credsPath()}.bak`;
  beforeEach(() => {
    mkdirSync(tmp.dir(), { recursive: true });
    writeFileSync(bak(), JSON.stringify(LOGIN), { mode: 0o644 });
  });

  it("mentions it in --status and in a plain --restore, and changes nothing", async () => {
    expect((await freshUser(["--status"])).out).toContain(`hand-made backup at ${bak()}`);
    const r = await freshUser(["--restore"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("--restore --adopt-bak");
    expect(existsSync(bak())).toBe(true);
    expect(existsSync(credsPath())).toBe(false);
  });

  it("puts it back as the saved login with --restore --adopt-bak", async () => {
    const r = await freshUser(["--restore", "--adopt-bak"]);
    expect(r.code).toBe(0);
    expect(r.prompts).toHaveLength(1);
    expect(readJson(credsPath())).toEqual(LOGIN);
    expect(existsSync(bak())).toBe(false);
    if (posix) expect(mode(credsPath())).toBe(0o600);
  });

  it("keeps both when a login is already saved", async () => {
    saveLogin({ ...LOGIN, email: "jdoe@school.edu" });
    const r = await freshUser(["--restore", "--adopt-bak"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Kept both");
    expect(readJson(credsPath()).email).toBe("jdoe@school.edu");
    expect(readJson(bak())).toEqual(LOGIN);
  });

  it("needs a person at a terminal like any restore", async () => {
    expect((await freshUser(["--restore", "--adopt-bak"], { extraEnv: { CODEX_SANDBOX: "seatbelt" } })).code).toBe(2);
    expect(existsSync(credsPath())).toBe(false);
  });
});

describe.runIf(posix)("fresh-user with Claude Code and Codex", () => {
  it("removes and restores both through their own CLIs, never writing ~/.claude.json itself", async () => {
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const claudeConfig = { numStartups: 3, projects: { "/work": {} }, mcpServers: { gradescope: MY_ENTRY, other: { command: "z" } } };
    writeJsonFile(claudeJsonPath(), claudeConfig);
    codexStore({ gradescope: codexGet(MY_ENTRY) });

    const reset = await freshUser();
    expect(reset.code).toBe(0);
    expect(claude.calls()).toContain("mcp remove --scope user gradescope");
    expect(codex.calls()).toContain("mcp remove gradescope");
    expect(readJson(claudeJsonPath()).mcpServers.gradescope).toBeUndefined();
    expect(readJson(join(home, "codex.json")).servers.gradescope).toBeUndefined();

    const restore = await freshUser(["--restore"]);
    expect(restore.code).toBe(0);
    expect(claude.calls()).toContain(`mcp add-json --scope user gradescope ${JSON.stringify(MY_ENTRY)}`);
    expect(codex.calls()).toContain("mcp add gradescope --env DEBUG=1 -- node /work/gradescope-mcp/build/index.js");
    expect(readJson(claudeJsonPath())).toEqual(claudeConfig);
    expect(readJson(join(home, "codex.json")).servers.gradescope).toEqual(codexGet(MY_ENTRY));
  });

  it("keeps the item in the snapshot when an app's CLI fails, and finishes on the next run", async () => {
    const claude = fakeCli("claude");
    writeJsonFile(claudeJsonPath(), { mcpServers: { gradescope: MY_ENTRY } });
    saveLogin();
    await freshUser();
    claude.failNext(true);
    const partial = await freshUser(["--restore"]);
    expect(partial.code).toBe(1);
    expect(partial.out).toContain("Could not put back the gradescope entry in Claude Code");
    expect(partial.out).toContain("The rest stays in");
    expect(readJson(credsPath())).toEqual(LOGIN);
    claude.failNext(false);
    expect((await freshUser(["--restore"])).code).toBe(0);
    expect(readJson(claudeJsonPath()).mcpServers.gradescope).toEqual(MY_ENTRY);
    expect(existsSync(snapshot())).toBe(false);
  });

  it("leaves a Codex entry in place when `codex mcp add` could not write it back", async () => {
    const codex = fakeCli("codex");
    codexStore({ gradescope: { ...codexGet(MY_ENTRY), startup_timeout_sec: 30 } });
    const r = await freshUser();
    expect(r.out).toContain("cannot put back, so it is left in place");
    expect(codex.calls()).not.toContain("mcp remove");
  });
});

describe("parseCodexEntry", () => {
  it("accepts what `codex mcp add` writes and rejects anything it cannot", () => {
    expect(parseCodexEntry(codexGet(MY_ENTRY))).toEqual(MY_ENTRY);
    expect(parseCodexEntry(codexGet(SETUP_ENTRY))).toEqual({ ...SETUP_ENTRY, env: {} });
    expect(parseCodexEntry({ ...codexGet(MY_ENTRY), enabled: false })).toBe("unsupported");
    const withCwd = codexGet(MY_ENTRY);
    withCwd.transport.cwd = "/work" as never;
    expect(parseCodexEntry(withCwd)).toBe("unsupported");
    expect(parseCodexEntry({ name: "gradescope", transport: { type: "streamable_http", url: "https://x" } })).toBe("unsupported");
  });
});
