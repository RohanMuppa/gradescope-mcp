import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs maintainer script, not part of the compiled package
import { main, restore, reset, status } from "../scripts/fresh-user.mjs";

const posix = process.platform !== "win32";

let home: string;
let env: NodeJS.ProcessEnv;
let lines: string[];

const claudeStore = () => join(home, "claude-dir", ".claude.json");
const codexStore = () => join(home, "codex.json");
const desktopPath = () => join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
const cursorPath = () => join(home, ".cursor", "mcp.json");
const credsPath = () => join(env.GRADESCOPE_MCP_CONFIG_DIR as string, "credentials.json");
const snapshot = () => join(home, "cfg", "gradescope-mcp-fresh-user");
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const put = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
};
const deps = () => ({ platform: "darwin" as const, home, env, out: (l: string) => lines.push(l) });

const OLD = { command: "node", args: ["/work/build/index.js"], env: { GRADESCOPE_EMAIL: "you@school.edu" } };
const OTHER = { command: "other", args: ["--x"] };

/** Stand-ins for `claude` and `codex` that edit a JSON file the way the real CLIs edit their config. */
function fakeCli(name: "claude" | "codex", store: string) {
  const script = `#!/bin/sh
case "$1" in --version) echo v1; exit 0;; esac
exec node -e '
const fs=require("fs"),a=process.argv.slice(1),store=${JSON.stringify(store)};
let c={};try{c=JSON.parse(fs.readFileSync(store,"utf8"))}catch{}
c.mcpServers=c.mcpServers||{};
const save=()=>fs.writeFileSync(store,JSON.stringify(c));
const sub=a[1];
if(sub==="remove"){if(!c.mcpServers.gradescope)process.exit(1);delete c.mcpServers.gradescope;save()}
else if(sub==="add-json"){c.mcpServers.gradescope=JSON.parse(a[a.length-1]);save()}
else if(sub==="add"){const i=a.indexOf("--"),env={};
  a.slice(0,i).forEach((x,k)=>{if(x==="--env")env[a[k+1].split("=")[0]]=a[k+1].split("=")[1]});
  c.mcpServers.gradescope={type:"stdio",command:a[i+1],args:a.slice(i+2),env};save()}
else if(sub==="get"){const e=c.mcpServers.gradescope;if(!e)process.exit(1);console.log(JSON.stringify({transport:e}))}
' -- "$@"
`;
  const file = join(home, "bin", name);
  writeFileSync(file, script);
  chmodSync(file, 0o755);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "gs-fresh-"));
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, "claude-dir"));
  env = {
    PATH: `${join(home, "bin")}:${dirname(process.execPath)}:/usr/bin:/bin`,
    CLAUDE_CONFIG_DIR: join(home, "claude-dir"),
    GRADESCOPE_MCP_CONFIG_DIR: join(home, "cfg", "gradescope-mcp"),
    HOME: home,
  };
  lines = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function seed() {
  put(desktopPath(), { theme: "dark", mcpServers: { gradescope: OLD, other: OTHER } });
  put(cursorPath(), { mcpServers: { gradescope: { command: "npx", args: ["-y", "gradescope-mcp@latest"] } } });
  put(claudeStore(), { numStartups: 7, mcpServers: { gradescope: { type: "stdio", ...OLD }, keep: OTHER } });
  put(codexStore(), { mcpServers: { gradescope: { type: "stdio", ...OLD } } });
  mkdirSync(env.GRADESCOPE_MCP_CONFIG_DIR as string, { recursive: true });
  writeFileSync(credsPath(), '{"email":"you@school.edu","password":"pw"}', { mode: 0o600 });
}

describe.skipIf(!posix)("fresh-user", () => {
  beforeEach(() => {
    fakeCli("claude", claudeStore());
    fakeCli("codex", codexStore());
  });

  it("reset removes only gradescope entries and sets the login aside", () => {
    seed();
    expect(reset({}, deps()).code).toBe(0);
    expect(readJson(desktopPath())).toEqual({ theme: "dark", mcpServers: { other: OTHER } });
    expect(readJson(cursorPath())).toEqual({ mcpServers: {} });
    expect(readJson(claudeStore())).toEqual({ numStartups: 7, mcpServers: { keep: OTHER } });
    expect(readJson(codexStore()).mcpServers.gradescope).toBeUndefined();
    expect(existsSync(credsPath())).toBe(false);
    expect(statSync(join(snapshot(), "credentials.json")).mode & 0o777).toBe(0o600);
    expect(statSync(snapshot()).mode & 0o777).toBe(0o700);
  });

  it("restore puts every entry and the login back, then removes the snapshot", () => {
    seed();
    const before = { desktop: readJson(desktopPath()), cursor: readJson(cursorPath()), claude: readJson(claudeStore()) };
    const creds = readFileSync(credsPath(), "utf8");
    reset({}, deps());
    expect(restore({}, deps()).code).toBe(0);
    expect(readJson(desktopPath())).toEqual(before.desktop);
    expect(readJson(cursorPath())).toEqual(before.cursor);
    expect(readJson(claudeStore())).toEqual(before.claude);
    expect(readJson(codexStore()).mcpServers.gradescope).toMatchObject({ command: "node", args: OLD.args, env: OLD.env });
    expect(readFileSync(credsPath(), "utf8")).toBe(creds);
    expect(statSync(credsPath()).mode & 0o777).toBe(0o600);
    expect(existsSync(snapshot())).toBe(false);
  });

  it("a second reset refuses and keeps the original snapshot", () => {
    seed();
    reset({}, deps());
    const manifest = readFileSync(join(snapshot(), "manifest.json"), "utf8");
    expect(reset({}, deps()).code).toBe(1);
    expect(readFileSync(join(snapshot(), "manifest.json"), "utf8")).toBe(manifest);
  });

  it("restore twice is safe", () => {
    seed();
    reset({}, deps());
    restore({}, deps());
    const desktop = readFileSync(desktopPath(), "utf8");
    expect(restore({}, deps()).code).toBe(0);
    expect(readFileSync(desktopPath(), "utf8")).toBe(desktop);
  });

  it("replaces the entry setup added with the original on restore", () => {
    seed();
    reset({}, deps());
    put(desktopPath(), { theme: "dark", mcpServers: { gradescope: { command: "npx", args: ["-y", "gradescope-mcp@latest"] }, other: OTHER } });
    restore({}, deps());
    expect(readJson(desktopPath()).mcpServers.gradescope).toEqual(OLD);
  });

  it("keeps a login created after reset and saves the old one as .bak", () => {
    seed();
    reset({}, deps());
    writeFileSync(credsPath(), '{"email":"new@school.edu","password":"new"}', { mode: 0o600 });
    expect(restore({}, deps()).code).toBe(0);
    expect(readJson(credsPath()).email).toBe("new@school.edu");
    expect(readJson(`${credsPath()}.bak`).email).toBe("you@school.edu");
    expect(lines.join("\n")).toContain("new login");
  });

  it("leaves invalid JSON untouched and says so", () => {
    seed();
    writeFileSync(cursorPath(), "{ not json");
    expect(reset({}, deps()).code).toBe(0);
    expect(readFileSync(cursorPath(), "utf8")).toBe("{ not json");
    expect(lines.join("\n")).toContain("not valid JSON");
    expect(readJson(desktopPath()).mcpServers.gradescope).toBeUndefined();
  });

  it("dry run changes nothing", () => {
    seed();
    const desktop = readFileSync(desktopPath(), "utf8");
    reset({ dryRun: true }, deps());
    expect(readFileSync(desktopPath(), "utf8")).toBe(desktop);
    expect(existsSync(snapshot())).toBe(false);
    expect(existsSync(credsPath())).toBe(true);
  });

  it("status reports what is set aside", () => {
    seed();
    reset({}, deps());
    lines = [];
    status({}, deps());
    expect(lines.join("\n")).toContain("Claude Desktop: removed");
  });

  it("recognizes a hand-made credentials.json.bak and adopts it only on request", () => {
    mkdirSync(env.GRADESCOPE_MCP_CONFIG_DIR as string, { recursive: true });
    writeFileSync(`${credsPath()}.bak`, '{"email":"you@school.edu","password":"pw"}', { mode: 0o600 });
    expect(restore({}, deps()).code).toBe(0);
    expect(existsSync(credsPath())).toBe(false);
    expect(lines.join("\n")).toContain("--adopt-bak");
    expect(restore({ adoptBak: true }, deps()).code).toBe(0);
    expect(readJson(credsPath()).email).toBe("you@school.edu");
    expect(existsSync(`${credsPath()}.bak`)).toBe(false);
    expect(statSync(credsPath()).mode & 0o777).toBe(0o600);
  });

  it("main rejects unknown options", () => {
    expect(main(["--nope"], deps())).toBe(2);
  });
});
