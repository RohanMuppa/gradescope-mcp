import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "../../src/mcp/tools/auth.js";
import { connectFake } from "../helpers/harness.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

const TOOL_LIKE = /\b(?:list|get|update|upload|download|gradescope|clear)_[a-z_]+\b/g;

describe("docs only name tools that exist", () => {
  it("README and the server instructions", async () => {
    const { client } = await connectFake({});
    const names = new Set((await client.listTools()).tools.map((t) => t.name));
    const readme = readFileSync(join(import.meta.dirname, "../../README.md"), "utf8");
    for (const text of [readme, SERVER_INSTRUCTIONS]) {
      for (const word of text.match(TOOL_LIKE) ?? []) {
        if (word.startsWith("gradescope_mcp")) continue;
        expect(names.has(word), `${word} is not a registered tool`).toBe(true);
      }
    }
  });

  it("every registered tool is in the README", async () => {
    const { client } = await connectFake({});
    const readme = readFileSync(join(import.meta.dirname, "../../README.md"), "utf8");
    for (const t of (await client.listTools()).tools) expect(readme, t.name).toContain(`\`${t.name}\``);
  });

  it("every tool has a real description", async () => {
    const { client } = await connectFake({});
    for (const t of (await client.listTools()).tools) {
      expect(t.description?.length ?? 0, t.name).toBeGreaterThan(20);
    }
  });
});
