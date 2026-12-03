#!/usr/bin/env node
/**
 * Maintainer tool: set aside this machine's Gradescope MCP setup so the new-user install flow can be
 * tried from scratch, then put it back. Not shipped in the npm package. Needs `npm run build` first.
 * Usage and what it touches: docs/internals/architecture.md ("Testing the new-user flow").
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { configDir, credentialsPath } from "../build/auth/credentials.js";
import { claudeDesktopConfigPath, defaultDeps } from "../build/setup.js";

const SNAPSHOT_NAME = "gradescope-mcp-fresh-user";
const SERVER = "gradescope";
const PROJECT = "Gradescope MCP";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

export function snapshotDir(env) {
  return path.join(path.dirname(configDir(env)), SNAPSHOT_NAME);
}

const manifestPath = (env) => path.join(snapshotDir(env), "manifest.json");

function writeAtomic(file, text, mode) {
  const staged = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  fs.writeFileSync(staged, text, { mode });
  fs.renameSync(staged, file);
}

function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    fs.copyFileSync(from, to);
    fs.chmodSync(to, 0o600);
    fs.rmSync(from);
  }
}

function readJsonFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { state: "missing" };
    throw err;
  }
  try {
    const parsed = JSON.parse(text);
    return isObject(parsed) ? { state: "ok", config: parsed } : { state: "invalid" };
  } catch {
    return { state: "invalid" };
  }
}

function writeJsonConfig(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o644;
  writeAtomic(file, `${JSON.stringify(config, null, 2)}\n`, mode);
}

/** An app whose entry is the `mcpServers.gradescope` key of a JSON file. */
function jsonFileApp(app, file) {
  return {
    app,
    kind: "file",
    file,
    available: () => fs.existsSync(file),
    read() {
      const r = readJsonFile(file);
      if (r.state === "invalid") return { state: "invalid" };
      const entry = r.state === "ok" && isObject(r.config.mcpServers) ? r.config.mcpServers[SERVER] : undefined;
      return entry === undefined ? { state: "none" } : { state: "found", entry };
    },
    remove() {
      const r = readJsonFile(file);
      if (r.state !== "ok") return;
      delete r.config.mcpServers[SERVER];
      writeJsonConfig(file, r.config);
    },
    put(entry) {
      const r = readJsonFile(file);
      if (r.state === "invalid") throw new Error(`${file} is not valid JSON, so it was left untouched`);
      const config = r.state === "ok" ? r.config : {};
      config.mcpServers = { ...(isObject(config.mcpServers) ? config.mcpServers : {}), [SERVER]: entry };
      writeJsonConfig(file, config);
    },
  };
}

function winQuote(deps, arg) {
  return deps.platform === "win32" ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function claudeCodeApp(deps) {
  const file = path.join(deps.env.CLAUDE_CONFIG_DIR || deps.home, ".claude.json");
  return {
    app: "Claude Code",
    kind: "claude-code",
    file,
    available: () => deps.run("claude", ["--version"]).status === 0,
    read() {
      const r = readJsonFile(file);
      if (r.state === "invalid") return { state: "invalid" };
      const entry = r.state === "ok" && isObject(r.config.mcpServers) ? r.config.mcpServers[SERVER] : undefined;
      return entry === undefined ? { state: "none" } : { state: "found", entry };
    },
    remove() {
      if (deps.run("claude", ["mcp", "remove", SERVER, "-s", "user"]).status !== 0) {
        throw new Error("`claude mcp remove` failed");
      }
    },
    put(entry) {
      this.removeIfPresent();
      const json = winQuote(deps, JSON.stringify(entry));
      if (deps.run("claude", ["mcp", "add-json", "-s", "user", SERVER, json]).status !== 0) {
        throw new Error("`claude mcp add-json` failed");
      }
    },
    removeIfPresent() {
      if (this.read().state === "found") this.remove();
    },
    otherScopes() {
      const r = readJsonFile(file);
      if (r.state !== "ok" || !isObject(r.config.projects)) return [];
      return Object.entries(r.config.projects)
        .filter(([, p]) => isObject(p) && isObject(p.mcpServers) && SERVER in p.mcpServers)
        .map(([dir]) => dir);
    },
  };
}

function codexApp(deps) {
  const stdioOnly = (t) => isObject(t) && typeof t.command === "string";
  return {
    app: "Codex",
    kind: "codex",
    available: () => deps.run("codex", ["--version"]).status === 0,
    read() {
      const r = deps.run("codex", ["mcp", "get", SERVER, "--json"]);
      if (r.status !== 0) return { state: "none" };
      try {
        const transport = JSON.parse(r.stdout).transport;
        return stdioOnly(transport) ? { state: "found", entry: transport } : { state: "unsupported" };
      } catch {
        return { state: "unsupported" };
      }
    },
    remove() {
      if (deps.run("codex", ["mcp", "remove", SERVER]).status !== 0) throw new Error("`codex mcp remove` failed");
    },
    put(entry) {
      if (this.read().state !== "none") this.remove();
      const env = Object.entries(isObject(entry.env) ? entry.env : {}).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
      const args = ["mcp", "add", SERVER, ...env, "--", entry.command, ...(Array.isArray(entry.args) ? entry.args : [])];
      if (deps.run("codex", args).status !== 0) throw new Error("`codex mcp add` failed");
    },
  };
}

function apps(deps) {
  const list = [];
  const desktop = claudeDesktopConfigPath(deps);
  if (desktop) list.push(jsonFileApp("Claude Desktop", desktop));
  list.push(jsonFileApp("Cursor", path.join(deps.home, ".cursor", "mcp.json")));
  list.push(claudeCodeApp(deps), codexApp(deps));
  return list;
}

function makeDeps(overrides = {}) {
  const deps = defaultDeps(overrides);
  const write = overrides.out ?? ((line) => process.stdout.write(`${line}\n`));
  return { ...deps, out: (line) => write(`${PROJECT}: ${line}`) };
}

function readManifest(env) {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(env), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Error(`${manifestPath(env)} is unreadable (${err.message}); fix or delete ${snapshotDir(env)} by hand`);
  }
}

const saveManifest = (env, manifest) => writeAtomic(manifestPath(env), `${JSON.stringify(manifest, null, 2)}\n`, 0o600);
const legacyBak = (env) => `${credentialsPath(env)}.bak`;

export function reset({ dryRun = false } = {}, overrides = {}) {
  const deps = makeDeps(overrides);
  const { env, out } = deps;
  if (readManifest(env)) {
    out(`Already reset: ${snapshotDir(env)} holds the original setup. Run with --restore first.`);
    return { code: 1 };
  }
  const manifest = { version: 1, createdAt: new Date().toISOString(), entries: [], credentials: null };
  const targets = [];
  for (const app of apps(deps)) {
    if (!app.available()) continue;
    const found = app.read();
    if (found.state === "invalid") out(`${app.app}: ${app.file} is not valid JSON, left untouched`);
    else if (found.state === "unsupported") out(`${app.app}: its ${SERVER} entry is not a command server, left untouched`);
    else if (found.state === "found") {
      targets.push(app);
      manifest.entries.push({ app: app.app, kind: app.kind, file: app.file, entry: found.entry, removedAt: null });
    } else out(`${app.app}: no ${SERVER} entry`);
    if (app.otherScopes?.().length) {
      out(`${app.app}: also has project-scope entries in ${app.otherScopes().join(", ")} (not touched)`);
    }
  }
  const creds = credentialsPath(env);
  const hasCreds = fs.existsSync(creds);
  if (hasCreds) manifest.credentials = { from: creds, movedAt: null };

  if (dryRun) {
    for (const e of manifest.entries) out(`Would remove the ${SERVER} entry from ${e.app}.`);
    out(hasCreds ? `Would move ${creds} into ${snapshotDir(env)}.` : "No saved login found.");
    return { code: 0 };
  }
  if (manifest.entries.length === 0 && !hasCreds) {
    out("Nothing to set aside. This machine already looks like a new user's.");
    return { code: 0 };
  }

  const dir = snapshotDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  saveManifest(env, manifest);
  let code = 0;
  for (const [i, app] of targets.entries()) {
    try {
      app.remove();
      manifest.entries[i].removedAt = new Date().toISOString();
      out(`${app.app}: removed the ${SERVER} entry.`);
    } catch (err) {
      code = 1;
      out(`${app.app}: could not remove (${err.message}). Run --restore to undo.`);
    }
    saveManifest(env, manifest);
  }
  if (hasCreds) {
    moveFile(creds, path.join(dir, "credentials.json"));
    manifest.credentials.movedAt = new Date().toISOString();
    saveManifest(env, manifest);
    out(`Saved login moved to ${dir}. Gradescope sessions were not ended.`);
  }
  out(`Set aside in ${dir}.`);
  out("Next: open a NEW AI app session and paste the install prompt from the README. Undo with: npm run fresh-user -- --restore");
  return { code };
}

export function restore({ dryRun = false, adoptBak = false } = {}, overrides = {}) {
  const deps = makeDeps(overrides);
  const { env, out } = deps;
  const manifest = readManifest(env);
  if (!manifest) return restoreLegacy({ dryRun, adoptBak }, deps);

  const dir = snapshotDir(env);
  let code = 0;
  const byKind = new Map(apps(deps).map((a) => [`${a.kind}:${a.app}`, a]));
  for (const rec of manifest.entries) {
    const app = byKind.get(`${rec.kind}:${rec.app}`);
    if (!app) {
      out(`${rec.app}: not available on this system, kept in the snapshot.`);
      code = 1;
      continue;
    }
    const now = app.read();
    if (now.state === "found" && JSON.stringify(now.entry) === JSON.stringify(rec.entry)) {
      out(`${rec.app}: already restored.`);
      continue;
    }
    if (dryRun) {
      out(`Would ${now.state === "found" ? "replace the current" : "put back the"} ${SERVER} entry in ${rec.app}.`);
      continue;
    }
    try {
      app.put(rec.entry);
      out(`${rec.app}: ${now.state === "found" ? "replaced the current entry with the original" : "put back the original entry"}.`);
    } catch (err) {
      code = 1;
      out(`${rec.app}: could not restore (${err.message}), kept in the snapshot.`);
    }
  }

  const saved = path.join(dir, "credentials.json");
  if (fs.existsSync(saved)) {
    const target = credentialsPath(env);
    if (dryRun) out(fs.existsSync(target) ? `Would keep the new login and save the old one as ${target}.bak.` : `Would move the saved login back to ${target}.`);
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      if (fs.existsSync(target)) {
        const bak = fs.existsSync(`${target}.bak`) ? `${target}.bak.${Date.now()}` : `${target}.bak`;
        moveFile(saved, bak);
        out(`A new login exists, so it was kept. The old one is at ${bak}.`);
      } else {
        moveFile(saved, target);
        out(`Saved login moved back to ${target}.`);
      }
    }
  }

  if (dryRun) return { code };
  if (code === 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    out("Restored. Open a new AI app session to load the original setup.");
  } else {
    out(`Some items were not restored. The snapshot stays at ${dir}; run --restore again after fixing them.`);
  }
  return { code };
}

function restoreLegacy({ dryRun, adoptBak }, { env, out }) {
  const bak = legacyBak(env);
  if (!fs.existsSync(bak)) {
    out("Nothing to restore: no snapshot and no credentials.json.bak.");
    return { code: 0 };
  }
  const target = credentialsPath(env);
  if (fs.existsSync(target)) {
    out(`Found ${bak} but ${target} already exists, so nothing was changed. Compare them by hand.`);
    return { code: 1 };
  }
  if (!adoptBak || dryRun) {
    out(`No snapshot, but ${bak} looks like a hand-made backup of the login.`);
    out(`${dryRun ? "Would rename" : "Would rename (add --adopt-bak to do it)"} it to ${target}.`);
    out("The old Claude Code entry is not restored; setup adds `npx -y gradescope-mcp@latest`.");
    return { code: 0 };
  }
  fs.renameSync(bak, target);
  fs.chmodSync(target, 0o600);
  out(`Login restored: ${bak} renamed to ${target}.`);
  return { code: 0 };
}

export function status(_opts = {}, overrides = {}) {
  const { env, out } = makeDeps(overrides);
  const manifest = readManifest(env);
  if (manifest) {
    out(`Set aside at ${snapshotDir(env)} (since ${manifest.createdAt}):`);
    for (const e of manifest.entries) out(`  ${e.app}: ${e.removedAt ? "removed" : "NOT removed"} ${SERVER} entry (${e.entry.command ?? "entry"})`);
    out(`  Saved login: ${manifest.credentials ? (manifest.credentials.movedAt ? "moved aside" : "NOT moved") : "none found"}`);
  } else out("Nothing is set aside.");
  if (!manifest && fs.existsSync(legacyBak(env))) out(`Hand-made backup found: ${legacyBak(env)} (restore with --restore --adopt-bak).`);
  return { code: 0 };
}

export function main(argv, overrides = {}) {
  const flags = new Set(argv);
  if (flags.has("--help") || flags.has("-h")) {
    process.stdout.write(`${PROJECT}: fresh-user. Make this machine look like a new user's, then undo it.
  npm run fresh-user                       set aside the gradescope server entries and saved login
  npm run fresh-user -- --restore          put them back
  npm run fresh-user -- --status           show what is set aside
  npm run fresh-user -- --dry-run          with reset or restore, print the plan only
  npm run fresh-user -- --restore --adopt-bak   restore a hand-made credentials.json.bak
`);
    return 0;
  }
  const known = new Set(["--restore", "--status", "--dry-run", "--adopt-bak"]);
  const bad = argv.filter((a) => !known.has(a));
  if (bad.length) {
    process.stderr.write(`${PROJECT}: Unknown option ${bad[0]}. Options: --restore, --status, --dry-run, --adopt-bak\n`);
    return 2;
  }
  const opts = { dryRun: flags.has("--dry-run"), adoptBak: flags.has("--adopt-bak") };
  if (flags.has("--status")) return status(opts, overrides).code;
  if (flags.has("--restore") || flags.has("--adopt-bak")) return restore(opts, overrides).code;
  return reset(opts, overrides).code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
