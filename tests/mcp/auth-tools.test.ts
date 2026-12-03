import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/mcp/server.js";
import { loadStoredAuth } from "../../src/auth/credentials.js";
import { createMockGradescope, GOOD_EMAIL, GOOD_PASSWORD } from "../helpers/mock-gradescope.js";
import { useTempConfigDir } from "../helpers/temp-config.js";

useTempConfigDir();

async function connect() {
  const gs = createMockGradescope();
  const { server, cache } = createServer({ fetch: gs.fetch });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
  await Promise.all([client.connect(ct), server.connect(st)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as Array<{ text: string }>)[0].text;
    return { isError: res.isError === true, text, json: JSON.parse(text) };
  };
  return { client, server, cache, call };
}

describe("auth tools", () => {
  it("registers the three tools and server instructions", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(["gradescope_login", "gradescope_auth_status", "gradescope_logout"])
    );
    const login = (await client.listTools()).tools.find((t) => t.name === "gradescope_login")!;
    expect(login.description).toContain("reset_password");
    expect(login.description).toMatch(/never echo the password/i);
    expect(client.getInstructions()).toContain("gradescope_login");
    expect(client.getInstructions()).toContain("AUTH_REQUIRED");
  });

  it("sends the user to the terminal login first, and to gradescope_login only without a terminal", async () => {
    const { client, call } = await connect();
    const login = (await client.listTools()).tools.find((t) => t.name === "gradescope_login")!;
    const status = await call("gradescope_auth_status");
    for (const text of [client.getInstructions()!, login.description!, status.json.message as string]) {
      expect(text).toContain("npx -y gradescope-mcp@latest login");
      expect(text).toMatch(/only if they have no terminal/i);
      expect(text.indexOf("gradescope-mcp@latest login")).toBeLessThan(text.indexOf("call gradescope_login"));
    }
  });

  it("walks through status, login, status, logout", async () => {
    const { call } = await connect();

    expect((await call("gradescope_auth_status")).json).toMatchObject({ signedIn: false });

    const login = await call("gradescope_login", { email: GOOD_EMAIL, password: GOOD_PASSWORD });
    expect(login.isError).toBe(false);
    expect(login.json.message).toContain(GOOD_EMAIL);
    expect(login.text).not.toContain(GOOD_PASSWORD);
    expect((await loadStoredAuth())?.email).toBe(GOOD_EMAIL);

    const status = await call("gradescope_auth_status");
    expect(status.json).toMatchObject({ signedIn: true, email: GOOD_EMAIL, source: "file" });
    expect(status.text).not.toContain(GOOD_PASSWORD);

    const out = await call("gradescope_logout");
    expect(out.json.removed).toBe(true);
    expect(await loadStoredAuth()).toBeNull();
    expect((await call("gradescope_logout")).json.removed).toBe(false);
  });

  it("logout clears cached Gradescope data and is marked destructive", async () => {
    const { client, cache, call } = await connect();
    cache.set("courses", { stale: true }, 60_000);
    await call("gradescope_logout");
    expect(cache.get("courses")).toBeUndefined();
    const tool = (await client.listTools()).tools.find((t) => t.name === "gradescope_logout")!;
    expect(tool.annotations?.destructiveHint).toBe(true);
    expect(tool.description).toMatch(/only when the user asks/i);
  });

  it("returns a plain-English error and saves nothing on a wrong password", async () => {
    const { call } = await connect();
    const res = await call("gradescope_login", { email: GOOD_EMAIL, password: "bad" });
    expect(res.isError).toBe(true);
    expect(res.json.code).toBe("INVALID_CREDENTIALS");
    expect(res.json.message).toContain("reset_password");
    expect(res.text).not.toContain("bad\"");
    expect(await loadStoredAuth()).toBeNull();
  });
});
