/**
 * Point the credential store at a throwaway directory and clear env overrides.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";

export function useTempConfigDir(): { dir: () => string } {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "gsmcp-"));
    process.env.GRADESCOPE_MCP_CONFIG_DIR = join(dir, "cfg");
    delete process.env.GRADESCOPE_EMAIL;
    delete process.env.GRADESCOPE_PASSWORD;
  });
  afterEach(async () => {
    delete process.env.GRADESCOPE_MCP_CONFIG_DIR;
    await rm(dir, { recursive: true, force: true });
  });
  return { dir: () => process.env.GRADESCOPE_MCP_CONFIG_DIR as string };
}
