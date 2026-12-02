/**
 * Helper functions for MCP tool responses.
 */

import { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { GradescopeError } from "../utils/errors.js";

/**
 * Create a successful tool response with optional cache metadata.
 */
export function toolResponse(
  data: unknown,
  meta?: {
    cached?: boolean;
    cacheAge?: number;
    ttl?: number;
  }
): CallToolResult {
  let response: unknown;

  if (meta && typeof data === "object" && data !== null) {
    response = {
      ...data,
      _cache: {
        cached: meta.cached ?? false,
        ...(meta.cacheAge !== undefined && { cacheAge: meta.cacheAge }),
        ...(meta.ttl !== undefined && { ttl: meta.ttl }),
      },
    };
  } else {
    response = data;
  }

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(response, null, 2),
      },
    ],
  };
}

/**
 * Create an error tool response from a GradescopeError.
 */
export function errorResponse(error: GradescopeError): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(error.toJSON(), null, 2),
      },
    ],
    isError: true,
  };
}

/** Booleans that arrive as the strings "true" or "false" from some clients. */
export const looseBoolean = () =>
  z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

/** Run a tool body; typed Gradescope errors become isError responses the assistant can act on. */
export async function guard(body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await body();
  } catch (err) {
    if (err instanceof GradescopeError) return errorResponse(err);
    throw err;
  }
}

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
export const WRITES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

export const CONFIRM_TEXT =
  "Must be true to actually make the change. Leave it false (the default) to get a preview. Only set it true after you have shown the user exactly what will change and they said yes.";

export function confirmField() {
  return looseBoolean().default(false).describe(CONFIRM_TEXT);
}
