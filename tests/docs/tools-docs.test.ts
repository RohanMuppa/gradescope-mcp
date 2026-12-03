import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "../../src/mcp/tools/auth.js";
import { connectFake } from "../helpers/harness.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const ROOT = join(import.meta.dirname, "../..");
const read = (relative: string) => readFileSync(join(ROOT, relative), "utf8");
const TOOL_LIKE = /\b(?:list|get|update|upload|download|gradescope|clear)_[a-z_]+\b/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(`${dir}/${e.name}`) : e.name.endsWith(".ts") ? [`${dir}/${e.name}`] : []
  );
}

describe("docs only name tools that exist", () => {
  it("README, LLMs.md, the reference and the server instructions", async () => {
    const { client } = await connectFake({});
    const names = new Set((await client.listTools()).tools.map((t) => t.name));
    for (const text of [read("README.md"), read("LLMs.md"), read("docs/reference/tools.md"), SERVER_INSTRUCTIONS]) {
      for (const word of text.match(TOOL_LIKE) ?? []) {
        if (word.startsWith("gradescope_mcp")) continue;
        expect(names.has(word), `${word} is not a registered tool`).toBe(true);
      }
    }
  });

  it("every registered tool is in the README and has a section in docs/reference/tools.md", async () => {
    const { client } = await connectFake({});
    const readme = read("README.md");
    const reference = read("docs/reference/tools.md");
    const tools = (await client.listTools()).tools;
    expect(tools.length).toBeGreaterThan(10);
    for (const t of tools) {
      expect(readme, `${t.name} missing from README.md`).toContain(`\`${t.name}\``);
      expect(reference, `${t.name} has no section in docs/reference/tools.md`).toMatch(
        new RegExp(`^## ${t.name}\\s*$`, "m")
      );
    }
  });

  it("every tool has a real description", async () => {
    const { client } = await connectFake({});
    for (const t of (await client.listTools()).tools) {
      expect(t.description?.length ?? 0, t.name).toBeGreaterThan(20);
    }
  });
});

describe("docs cover the rest of the user-visible surface", () => {
  it("troubleshooting names every error code", () => {
    const codes = [...read("src/utils/errors.ts").matchAll(/^\s+\| "([A-Z_]+)"/gm)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(8);
    const doc = read("docs/troubleshooting.md");
    for (const code of codes) expect(doc, `${code} missing from docs/troubleshooting.md`).toContain(`\`${code}\``);
  });

  it("settings names every GRADESCOPE_ variable the source reads", () => {
    const names = new Set<string>();
    for (const file of sourceFiles("src")) {
      for (const m of read(file).matchAll(/\bGRADESCOPE_[A-Z_]+\b/g)) names.add(m[0]);
    }
    expect(names.size).toBeGreaterThan(2);
    const doc = read("docs/reference/settings.md");
    for (const name of names) expect(doc, `${name} missing from docs/reference/settings.md`).toContain(name);
  });

  it("the CLI reference names every command", () => {
    const doc = read("docs/reference/cli.md");
    for (const command of ["setup", "login", "doctor", "status", "logout", "fresh-user"]) {
      expect(doc, command).toMatch(new RegExp(`^## ${command}\\s*$`, "m"));
    }
  });
});
