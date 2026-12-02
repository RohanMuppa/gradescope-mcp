/**
 * A fake gradescope.com that serves canned pages and JSON by path, for tool and runner tests.
 * Signed-in means the request carries signed_token=tok. Anything else on gradescope.com is 401.
 * Writes (non-GET) are recorded, never sent anywhere real.
 */

import { saveStoredAuth } from "../../src/auth/credentials.js";

export type Handler =
  | string
  | { status?: number; body?: string | Uint8Array; headers?: Record<string, string> }
  | ((req: { method: string; path: string; headers: Headers; body: unknown }) => Response | Promise<Response>);

export interface FakeCall {
  method: string;
  url: string;
  host: string;
  path: string;
  headers: Headers;
  body: unknown;
}

export const ROLE_DENIED = JSON.stringify({ warning: "You are not authorized to access this page." });

/** Routes are keyed "METHOD /path?query" or "METHOD /path". A key may start with a host: "GET host/path". */
export function createFakeSite(routes: Record<string, Handler>) {
  const calls: FakeCall[] = [];
  const table = new Map(Object.entries(routes));
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const path = `${url.pathname}${url.search}`;
    calls.push({ method, url: String(input), host: url.hostname, path, headers, body: init?.body });
    const handler =
      table.get(`${method} ${url.hostname}${path}`) ??
      table.get(`${method} ${path}`) ??
      table.get(`${method} ${url.pathname}`);
    if (url.hostname === "www.gradescope.com" && !/signed_token=tok/.test(headers.get("cookie") ?? "")) {
      return new Response("Unauthorized", { status: 401 });
    }
    if (handler === undefined) return new Response("not found", { status: 404 });
    if (typeof handler === "function") return handler({ method, path, headers, body: init?.body });
    if (typeof handler === "string") {
      return new Response(handler, { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response((handler.body ?? "") as BodyInit, { status: handler.status ?? 200, headers: handler.headers });
  }) as unknown as typeof globalThis.fetch;
  return {
    fetch: fetchFn,
    calls,
    writes: () => calls.filter((c) => c.method !== "GET"),
    gets: (prefix: string) => calls.filter((c) => c.method === "GET" && c.path.startsWith(prefix)),
  };
}

export async function signInFake(): Promise<void> {
  await saveStoredAuth({ email: "student@school.edu", password: "pw", cookies: { signed_token: "tok" } });
}

export const json = (value: unknown, status = 200): Handler => ({
  status,
  body: JSON.stringify(value),
  headers: { "content-type": "application/json" },
});

export const roleDenied: Handler = {
  status: 401,
  body: ROLE_DENIED,
  headers: { "content-type": "application/json" },
};
