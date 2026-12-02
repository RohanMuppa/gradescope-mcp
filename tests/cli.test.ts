import { describe, it, expect } from "vitest";
import { Readable } from "node:stream";
import { runCli, type CliIO } from "../src/cli.js";
import { loadStoredAuth } from "../src/auth/credentials.js";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "./helpers/mock-gradescope.js";
import { useTempConfigDir } from "./helpers/temp-config.js";

useTempConfigDir();

function makeIO(stdinText: string, extra: Partial<CliIO> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIO = {
    stdin: Readable.from([stdinText]),
    stdout: { write: (s) => out.push(s) },
    stderr: { write: (s) => err.push(s) },
    fetch: createMockGradescope().fetch,
    ...extra,
  };
  return { io, out: () => out.join(""), err: () => err.join("") };
}

describe("cli login --password-stdin", () => {
  it("reads the password from stdin, verifies, saves, and never prints it", async () => {
    const t = makeIO(`${GOOD_PASSWORD}\n`);
    const code = await runCli(["login", "--email", GOOD_EMAIL, "--password-stdin"], t.io);
    expect(code).toBe(0);
    expect(t.out()).toContain(`Signed in as ${GOOD_EMAIL}`);
    expect(t.out() + t.err()).not.toContain(GOOD_PASSWORD);
    expect(await loadStoredAuth()).toMatchObject({ email: GOOD_EMAIL, password: GOOD_PASSWORD });
  });

  it("exits 1 with a friendly message on a wrong password and saves nothing", async () => {
    const t = makeIO("wrong\n");
    const code = await runCli([`login`, `--email=${GOOD_EMAIL}`, "--password-stdin"], t.io);
    expect(code).toBe(1);
    expect(t.err()).toContain("reset_password");
    expect(await loadStoredAuth()).toBeNull();
  });

  it("requires --email with --password-stdin and rejects --password", async () => {
    expect(await runCli(["login", "--password-stdin"], makeIO("x").io)).toBe(2);
    const t = makeIO("");
    expect(await runCli(["login", "--password", "hunter2"], t.io)).toBe(2);
    expect(t.err()).toContain("--password-stdin");
  });
});

describe("cli interactive login", () => {
  it("prompts for email then password and saves", async () => {
    const t = makeIO("", {
      promptEmail: async () => GOOD_EMAIL,
      promptPassword: async () => GOOD_PASSWORD,
    });
    expect(await runCli(["login"], t.io)).toBe(0);
    expect((await loadStoredAuth())?.email).toBe(GOOD_EMAIL);
  });

  it("refuses to prompt without a terminal", async () => {
    const t = makeIO("");
    expect(await runCli(["login"], t.io)).toBe(2);
    expect(t.err()).toContain("--password-stdin");
  });
});

describe("cli status and logout", () => {
  it("shows state and signs out", async () => {
    const s1 = makeIO("");
    expect(await runCli(["status"], s1.io)).toBe(1);
    expect(s1.out()).toContain("Not signed in");

    await runCli(["login", "--email", GOOD_EMAIL, "--password-stdin"], makeIO(GOOD_PASSWORD).io);
    const s2 = makeIO("");
    expect(await runCli(["status"], s2.io)).toBe(0);
    expect(s2.out()).toContain(GOOD_EMAIL);
    expect(s2.out()).not.toContain(GOOD_PASSWORD);

    const s3 = makeIO("");
    expect(await runCli(["logout"], s3.io)).toBe(0);
    expect(s3.out()).toContain("Signed out");
    expect(await loadStoredAuth()).toBeNull();
  });

  it("rejects unknown commands", async () => {
    expect(await runCli(["bogus"], makeIO("").io)).toBe(2);
  });
});
