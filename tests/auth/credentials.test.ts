import { describe, it, expect } from "vitest";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  configDir,
  credentialsPath,
  deleteStoredAuth,
  loadStoredAuth,
  resolveCredentials,
  saveStoredAuth,
} from "../../src/auth/credentials.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

const cfg = useTempConfigDir();

describe("credential store", () => {
  it("round-trips email, password and cookies", async () => {
    await saveStoredAuth({ email: "a@b.edu", password: "pw", cookies: { s: "1" } });
    const loaded = await loadStoredAuth();
    expect(loaded).toMatchObject({ email: "a@b.edu", password: "pw", cookies: { s: "1" } });
    expect(Date.parse(loaded!.savedAt)).not.toBeNaN();
  });

  it.skipIf(process.platform === "win32")("writes the file 0600 in a 0700 directory", async () => {
    await saveStoredAuth({ email: "a@b.edu", password: "pw", cookies: {} });
    expect((await stat(credentialsPath())).mode & 0o777).toBe(0o600);
    expect((await stat(cfg.dir())).mode & 0o777).toBe(0o700);
  });

  it("leaves no temp files behind and overwrites atomically", async () => {
    await saveStoredAuth({ email: "a@b.edu", password: "one", cookies: {} });
    await saveStoredAuth({ email: "a@b.edu", password: "two", cookies: {} });
    expect(await readdir(cfg.dir())).toEqual(["credentials.json"]);
    expect((await loadStoredAuth())?.password).toBe("two");
  });

  it("returns null when nothing is saved or the file is corrupt", async () => {
    expect(await loadStoredAuth()).toBeNull();
    await saveStoredAuth({ email: "a@b.edu", password: "pw", cookies: {} });
    await writeFile(credentialsPath(), "{not json");
    expect(await loadStoredAuth()).toBeNull();
  });

  it("deletes the file and reports whether one existed", async () => {
    expect(await deleteStoredAuth()).toBe(false);
    await saveStoredAuth({ email: "a@b.edu", password: "pw", cookies: {} });
    expect(await deleteStoredAuth()).toBe(true);
    expect(await loadStoredAuth()).toBeNull();
  });

  it("lets env vars override the saved file", async () => {
    await saveStoredAuth({ email: "file@b.edu", password: "filepw", cookies: {} });
    expect(await resolveCredentials()).toMatchObject({ email: "file@b.edu", source: "file" });
    process.env.GRADESCOPE_EMAIL = "env@b.edu";
    process.env.GRADESCOPE_PASSWORD = "envpw";
    expect(await resolveCredentials()).toEqual({
      email: "env@b.edu",
      password: "envpw",
      source: "env",
    });
  });

  it("resolves the config dir from override, XDG, then ~/.config", () => {
    expect(configDir({ GRADESCOPE_MCP_CONFIG_DIR: "/x" })).toBe("/x");
    if (process.platform !== "win32") {
      expect(configDir({ XDG_CONFIG_HOME: "/xdg" })).toBe(join("/xdg", "gradescope-mcp"));
      expect(configDir({})).toMatch(/\.config[\\/]gradescope-mcp$/);
    }
  });
});
