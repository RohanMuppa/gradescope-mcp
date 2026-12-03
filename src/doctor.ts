/**
 * `gradescope-mcp doctor`: three checks that say whether the install works.
 */

import { authStatus } from "./auth/session.js";
import { gradescopeFetch } from "./gradescope/client.js";
import type { FetchLike } from "./gradescope/auth.js";
import { LOGIN_COMMAND } from "./setup.js";

export interface DoctorCheck {
  id: "node" | "signed_in" | "account";
  ok: boolean;
  line: string;
}

export interface DoctorResult {
  allOk: boolean;
  checks: DoctorCheck[];
}

export const MIN_NODE_MAJOR = 22;

export async function runDoctor(
  opts: { fetch?: FetchLike; nodeVersion?: string } = {}
): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];
  const version = opts.nodeVersion ?? process.version;
  const major = Number(/^v?(\d+)/.exec(version)?.[1] ?? 0);
  checks.push(
    major >= MIN_NODE_MAJOR
      ? { id: "node", ok: true, line: `Node ${version} is new enough` }
      : { id: "node", ok: false, line: `Node ${version} is too old. Install the LTS from https://nodejs.org/` }
  );

  const status = await authStatus();
  checks.push(
    status.signedIn
      ? { id: "signed_in", ok: true, line: `Signed in as ${status.email}` }
      : { id: "signed_in", ok: false, line: `Not signed in. Run: ${LOGIN_COMMAND}` }
  );

  if (status.signedIn) {
    try {
      const res = await gradescopeFetch("/account", {}, { fetch: opts.fetch });
      checks.push(
        res.status === 200
          ? { id: "account", ok: true, line: "Gradescope answered with your account page" }
          : { id: "account", ok: false, line: `Gradescope answered ${res.status} for your account page` }
      );
    } catch (err) {
      checks.push({ id: "account", ok: false, line: err instanceof Error ? err.message : String(err) });
    }
  }
  return { allOk: checks.length === 3 && checks.every((c) => c.ok), checks };
}

export function formatDoctor(result: DoctorResult): string {
  const lines = result.checks.map((c) => `  ${c.ok ? "ok  " : "FAIL"} ${c.line}`);
  lines.push(result.allOk ? "Everything works." : "Something needs fixing. See the FAIL lines.");
  return `${lines.join("\n")}\n`;
}
