import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, type CliIO } from "../src/cli.js";
import { saveStoredAuth } from "../src/auth/credentials.js";
import { runDoctor } from "../src/doctor.js";
import { runSetup } from "../src/setup.js";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "./helpers/mock-gradescope.js";
import { useTempConfigDir } from "./helpers/temp-config.js";

useTempConfigDir();

const posix = process.platform !== "win32";
const ARGV = ["npx", "-y", "gradescope-mcp@latest"];

let home: string;
let bin: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "gs-home-"));
  bin = join(home, "bin");
  mkdirSync(bin);
  env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, CLAUDE_CONFIG_DIR: join(home, "claude-dir"), HOME: home };
  mkdirSync(env.CLAUDE_CONFIG_DIR as string);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

/** A stand-in app CLI that records its calls and mimics where `claude` and `codex` keep their user config. */
function fakeCli(name: "claude" | "codex") {
  const log = join(home, `${name}.log`);
  const store = name === "claude" ? join(home, "claude-dir", ".claude.json") : join(home, "codex.json");
  const add =
    'const fs=require("fs"),p=process.argv[1];let c={};try{c=JSON.parse(fs.readFileSync(p,"utf8"))}catch{};' +
    'c.mcpServers={...c.mcpServers,gradescope:{command:process.argv[2],args:process.argv.slice(3)}};fs.writeFileSync(p,JSON.stringify(c))';
  const remove =
    'const fs=require("fs"),p=process.argv[1];const c=JSON.parse(fs.readFileSync(p,"utf8"));delete c.mcpServers.gradescope;fs.writeFileSync(p,JSON.stringify(c))';
  const get =
    'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const e=c.mcpServers&&c.mcpServers.gradescope;if(!e)process.exit(1);console.log(JSON.stringify({transport:{type:"stdio",...e}}))';
  const script = `#!/bin/sh
echo "$@" >> "${log}"
case "$1 $2" in
  "mcp add") shift 2; if [ "$1" = "--scope" ]; then shift 2; fi; shift; shift; node -e '${add}' "${store}" "$@";;
  "mcp remove") node -e '${remove}' "${store}";;
  "mcp get") node -e '${get}' "${store}";;
  *) echo "v1";;
esac
`;
  const file = join(bin, name);
  writeFileSync(file, script);
  chmodSync(file, 0o755);
  return { calls: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
}

const desktopPath = () => join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
const cursorPath = () => join(home, ".cursor", "mcp.json");
const deps = () => ({ platform: "darwin" as const, home, env });
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

describe("setup", () => {
  it("reports no_app when no supported app is found", async () => {
    const r = await runSetup({}, deps());
    expect(r).toMatchObject({ state: "no_app", apps: [], restart: [], next: { command: null, needsHuman: false } });
  });

  it("adds the server to Claude Desktop and Cursor, keeping their other servers", async () => {
    mkdirSync(join(desktopPath(), ".."), { recursive: true });
    writeFileSync(desktopPath(), JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" } } }));
    mkdirSync(join(home, ".cursor"));
    const r = await runSetup({ email: "you@school.edu" }, deps());
    expect(r.apps).toEqual([
      { app: "Claude Desktop", outcome: "added" },
      { app: "Cursor", outcome: "added" },
    ]);
    expect(r.restart).toEqual(["Claude Desktop", "Cursor"]);
    expect(r.state).toBe("ready_for_sign_in");
    expect(r.next).toEqual({
      command: "npx -y gradescope-mcp@latest login --email you@school.edu",
      needsHuman: true,
    });
    const desktop = readJson(desktopPath());
    expect(desktop.theme).toBe("dark");
    expect(desktop.mcpServers.other).toEqual({ command: "x" });
    expect(desktop.mcpServers.gradescope).toEqual({ command: ARGV[0], args: ARGV.slice(1) });
    expect(readJson(cursorPath()).mcpServers.gradescope.args).toEqual(ARGV.slice(1));
  });

  it("is idempotent: a second run changes nothing and restarts nothing", async () => {
    mkdirSync(join(home, ".cursor"));
    await runSetup({}, deps());
    const before = readFileSync(cursorPath(), "utf8");
    const r = await runSetup({}, deps());
    expect(r.apps).toEqual([{ app: "Cursor", outcome: "current" }]);
    expect(r.restart).toEqual([]);
    expect(readFileSync(cursorPath(), "utf8")).toBe(before);
  });

  it("leaves a different gradescope entry alone unless replace is set", async () => {
    mkdirSync(join(home, ".cursor"));
    writeFileSync(cursorPath(), JSON.stringify({ mcpServers: { gradescope: { command: "node", args: ["mine.js"] } } }));
    const kept = await runSetup({}, deps());
    expect(kept.apps).toEqual([{ app: "Cursor", outcome: "different_left" }]);
    expect(kept.restart).toEqual([]);
    expect(readJson(cursorPath()).mcpServers.gradescope.args).toEqual(["mine.js"]);
    const replaced = await runSetup({ replace: true }, deps());
    expect(replaced.apps).toEqual([{ app: "Cursor", outcome: "replaced" }]);
    expect(readJson(cursorPath()).mcpServers.gradescope.args).toEqual(ARGV.slice(1));
  });

  it("does not touch a config file that is not valid JSON", async () => {
    mkdirSync(join(home, ".cursor"));
    writeFileSync(cursorPath(), "{ not json");
    const r = await runSetup({}, deps());
    expect(r.apps[0]).toMatchObject({ app: "Cursor", outcome: "failed" });
    expect(readFileSync(cursorPath(), "utf8")).toBe("{ not json");
  });

  it("writes cmd /c npx on Windows", async () => {
    const appdata = join(home, "AppData", "Roaming");
    mkdirSync(join(appdata, "Claude"), { recursive: true });
    const winEnv = { ...env, APPDATA: appdata, LOCALAPPDATA: join(home, "AppData", "Local") };
    await runSetup({}, { platform: "win32", home, env: winEnv, run: () => ({ status: 1, stdout: "" }) });
    const entry = readJson(join(appdata, "Claude", "claude_desktop_config.json")).mcpServers.gradescope;
    expect(entry).toEqual({ command: "cmd", args: ["/c", "npx", "-y", "gradescope-mcp@latest"] });
  });

  it("reports signed_in with the doctor command when a login is saved", async () => {
    mkdirSync(join(home, ".cursor"));
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: {} } as never);
    const r = await runSetup({}, deps());
    expect(r.state).toBe("signed_in");
    expect(r.next).toEqual({ command: "npx -y gradescope-mcp@latest doctor --json", needsHuman: false });
  });

  it.runIf(posix)("registers Claude Code and Codex through their own CLIs, once", async () => {
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const first = await runSetup({}, deps());
    expect(first.apps).toEqual([
      { app: "Claude Code", outcome: "added" },
      { app: "Codex", outcome: "added" },
    ]);
    expect(claude.calls()).toContain("mcp add --scope user gradescope -- npx -y gradescope-mcp@latest");
    expect(codex.calls()).toContain("mcp add gradescope -- npx -y gradescope-mcp@latest");
    const second = await runSetup({}, deps());
    expect(second.apps).toEqual([
      { app: "Claude Code", outcome: "current" },
      { app: "Codex", outcome: "current" },
    ]);
    expect(claude.calls().match(/mcp add/g)).toHaveLength(1);
    expect(codex.calls().match(/mcp add/g)).toHaveLength(1);
  });

  it.runIf(posix)("replaces a different Claude Code entry only with replace", async () => {
    const claude = fakeCli("claude");
    writeFileSync(
      join(home, "claude-dir", ".claude.json"),
      JSON.stringify({ mcpServers: { gradescope: { command: "node", args: ["old.js"] } } })
    );
    expect((await runSetup({}, deps())).apps).toEqual([{ app: "Claude Code", outcome: "different_left" }]);
    expect(claude.calls()).not.toContain("mcp add");
    expect((await runSetup({ replace: true }, deps())).apps).toEqual([{ app: "Claude Code", outcome: "replaced" }]);
    expect(claude.calls()).toContain("mcp remove --scope user gradescope");
  });

  it("prints the JSON object through the CLI and exits 0, or 1 with no app", async () => {
    const out: string[] = [];
    const io: CliIO = {
      stdin: Readable.from([""]),
      stdout: { write: (s) => out.push(s) },
      stderr: { write: () => undefined },
      setupDeps: { ...deps(), run: () => ({ status: 1, stdout: "" }) },
    };
    expect(await runCli(["setup", "--json"], io)).toBe(1);
    expect(JSON.parse(out.join("")).state).toBe("no_app");
    mkdirSync(join(home, ".cursor"));
    out.length = 0;
    expect(await runCli(["setup", "--json", "--email", "you@school.edu"], io)).toBe(0);
    expect(JSON.parse(out.join("")).next.command).toContain("--email you@school.edu");
  });
});

describe("doctor", () => {
  it("passes when Node is new enough, a login is saved, and Gradescope answers", async () => {
    const mock = createMockGradescope({ liveTokens: ["tok"] });
    await saveStoredAuth({ email: GOOD_EMAIL, password: GOOD_PASSWORD, cookies: { signed_token: "tok" } } as never);
    const r = await runDoctor({ fetch: mock.fetch, nodeVersion: "v22.1.0" });
    expect(r.allOk).toBe(true);
    expect(r.checks.map((c) => [c.id, c.ok])).toEqual([["node", true], ["signed_in", true], ["account", true]]);
    expect(r.checks[1].line).toContain(GOOD_EMAIL);
    expect(JSON.stringify(r)).not.toContain(GOOD_PASSWORD);
  });

  it("fails each check with a line that names the fix", async () => {
    const r = await runDoctor({ fetch: createMockGradescope().fetch, nodeVersion: "v20.11.0" });
    expect(r.allOk).toBe(false);
    expect(r.checks[0]).toMatchObject({ id: "node", ok: false });
    expect(r.checks[0].line).toContain("nodejs.org");
    expect(r.checks[1]).toMatchObject({ id: "signed_in", ok: false });
    expect(r.checks[1].line).toContain("gradescope-mcp@latest login");
    expect(r.checks).toHaveLength(2);
  });

  it("reports an account request that Gradescope refuses", async () => {
    await saveStoredAuth({ email: GOOD_EMAIL, password: "wrong password", cookies: { signed_token: "dead" } } as never);
    const r = await runDoctor({ fetch: createMockGradescope().fetch, nodeVersion: "v22.0.0" });
    expect(r.allOk).toBe(false);
    expect(r.checks.at(-1)).toMatchObject({ id: "account", ok: false });
  });

  it("runs through the CLI as JSON with exit code 1 when a check fails", async () => {
    const out: string[] = [];
    const io: CliIO = {
      stdin: Readable.from([""]),
      stdout: { write: (s) => out.push(s) },
      stderr: { write: () => undefined },
      fetch: createMockGradescope().fetch,
    };
    expect(await runCli(["doctor", "--json"], io)).toBe(1);
    expect(JSON.parse(out.join("")).allOk).toBe(false);
  });
});

describe("login --email", () => {
  it("asks only for the password", async () => {
    const asked: string[] = [];
    const io: CliIO = {
      stdin: Readable.from([""]),
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      fetch: createMockGradescope().fetch,
      promptEmail: async () => {
        asked.push("email");
        return "other@school.edu";
      },
      promptPassword: async () => {
        asked.push("password");
        return GOOD_PASSWORD;
      },
    };
    expect(await runCli(["login", "--email", GOOD_EMAIL], io)).toBe(0);
    expect(asked).toEqual(["password"]);
  });
});
