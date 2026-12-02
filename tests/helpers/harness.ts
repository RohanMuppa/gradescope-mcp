/**
 * Connects an MCP client to createServer wired to a fake gradescope.com, signed in, with no rate limit.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { noLimit } from "../../src/gradescope/api.js";
import { createServer } from "../../src/mcp/server.js";
import { createFakeSite, signInFake, type Handler } from "./fake-site.js";

export async function connectFake(routes: Record<string, Handler>, opts: { signedIn?: boolean } = {}) {
  if (opts.signedIn !== false) await signInFake();
  const site = createFakeSite(routes);
  const { server, cache } = createServer({ fetch: site.fetch, limiter: noLimit, sleep: async () => undefined });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
  await Promise.all([client.connect(ct), server.connect(st)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as Array<{ text: string }>)[0].text;
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { isError: res.isError === true, text, json };
  };
  return { client, server, cache, site, call };
}
