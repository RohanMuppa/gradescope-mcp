import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(".github/scripts/npm-release.sh");
const hasTools = process.platform !== "win32" && ["jq", "bash"].every(
  (t) => spawnSync("which", [t]).status === 0,
);

// Fake npm, git and curl so the release script runs against an in-memory registry.
const NPM_STUB = `#!/usr/bin/env bash
S="$STATE"
case "$1" in
  view)
    spec=$2; field=$3
    if [ "$spec" = "gradescope-mcp" ]; then
      case "$field" in
        version|dist-tags.latest) cat "$S/latest" ;;
      esac
    else
      v=\${spec#gradescope-mcp@}
      if grep -qx "$v" "$S/versions"; then
        case "$field" in version) printf '%s' "$v" ;; gitHead) cat "$S/githead" ;; esac
      else
        echo "npm error code E404" >&2; exit 1
      fi
    fi ;;
  publish)
    echo "$*" >> "$S/publishes"
    v=$(node -p "require('./package.json').version")
    echo "$v" >> "$S/versions"
    case "$*" in *"--tag next"*) ;; *) printf '%s' "$v" > "$S/latest" ;; esac ;;
esac
`;
const GIT_STUB = `#!/usr/bin/env bash
[ "$1" = "ls-remote" ] && [ -f "$STATE/tagged" ] && echo "abc	refs/tags/v$(node -p "require('./package.json').version")"
exit 0
`;
const CURL_STUB = `#!/usr/bin/env bash
case "$*" in *"-w"*) printf 200 ;; *) echo '{"dist":{"tarball":"http://example.test/t.tgz"}}' ;; esac
`;

interface Scenario {
  version: string;
  latest: string;
  versions?: string[];
  tagged?: boolean;
  gitHead?: string;
}

function run(s: Scenario) {
  const dir = mkdtempSync(path.join(tmpdir(), "release-"));
  const bin = path.join(dir, "bin");
  const state = path.join(dir, "state");
  const work = path.join(dir, "work");
  for (const d of [bin, state, work]) mkdirSync(d);
  for (const [n, body] of [["npm", NPM_STUB], ["git", GIT_STUB], ["curl", CURL_STUB]]) {
    writeFileSync(path.join(bin, n), body);
    chmodSync(path.join(bin, n), 0o755);
  }
  writeFileSync(
    path.join(work, "package.json"),
    JSON.stringify({ name: "gradescope-mcp", version: s.version }),
  );
  writeFileSync(path.join(state, "latest"), s.latest);
  writeFileSync(path.join(state, "versions"), (s.versions ?? [s.latest]).join("\n") + "\n");
  writeFileSync(path.join(state, "githead"), s.gitHead ?? "");
  if (s.tagged) writeFileSync(path.join(state, "tagged"), "");
  const out = path.join(dir, "out");
  writeFileSync(out, "");
  const r = spawnSync("bash", [SCRIPT], {
    cwd: work,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      STATE: state,
      GITHUB_OUTPUT: out,
      GITHUB_SHA: "thissha",
      NPM_VERIFY_INTERVAL: "0",
    },
  });
  const outputs = Object.fromEntries(
    readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("=")),
  );
  let publishes: string[] = [];
  try {
    publishes = readFileSync(path.join(state, "publishes"), "utf8").trim().split("\n");
  } catch {}
  return { status: r.status, outputs, publishes, log: r.stdout + r.stderr };
}

describe.skipIf(!hasTools)("npm-release.sh decisions", () => {
  it("publishes a newer stable version with provenance and no extra tag", () => {
    const r = run({ version: "1.0.1", latest: "1.0.0", versions: ["0.0.0-stage", "1.0.0"] });
    expect(r.status).toBe(0);
    expect(r.publishes).toEqual(["publish --provenance --access public"]);
    expect(r.outputs).toMatchObject({ version: "1.0.1", published: "true" });
  });

  it("compares against a placeholder latest without breaking", () => {
    const r = run({ version: "1.0.0", latest: "0.0.0-stage", versions: ["0.0.0-stage"], tagged: false });
    expect(r.status).toBe(0);
    expect(r.publishes).toHaveLength(1);
    expect(r.outputs.published).toBe("true");
  });

  it("skips when the version equals latest and the release tag exists", () => {
    const r = run({ version: "1.0.0", latest: "1.0.0", tagged: true });
    expect(r.status).toBe(0);
    expect(r.publishes).toEqual([]);
    expect(r.outputs.published).toBe("false");
  });

  it("finishes the GitHub release for the hand-published baseline without republishing", () => {
    const r = run({ version: "1.0.0", latest: "1.0.0", tagged: false, gitHead: "" });
    expect(r.status).toBe(0);
    expect(r.publishes).toEqual([]);
    expect(r.outputs.published).toBe("true");
  });

  it("does not tag a baseline that npm built from another commit", () => {
    const r = run({ version: "1.0.0", latest: "1.0.0", tagged: false, gitHead: "othersha" });
    expect(r.status).toBe(0);
    expect(r.outputs.published).toBe("false");
  });

  it("never publishes an older version over a newer latest", () => {
    const r = run({ version: "1.0.0", latest: "1.2.0", versions: ["1.0.0", "1.2.0"] });
    expect(r.publishes).toEqual([]);
    expect(r.outputs.published).toBe("false");
  });

  it("publishes a prerelease under next and leaves latest alone", () => {
    const r = run({ version: "1.1.0-rc.1", latest: "1.0.0" });
    expect(r.publishes).toEqual(["publish --provenance --access public --tag next"]);
    expect(r.outputs.published).toBe("true");
  });

  it("skips a prerelease that is already on npm", () => {
    const r = run({ version: "1.1.0-rc.1", latest: "1.0.0", versions: ["1.0.0", "1.1.0-rc.1"] });
    expect(r.publishes).toEqual([]);
    expect(r.outputs.published).toBe("false");
  });

  it("fails with a manual command when a newer version sits under another tag", () => {
    const r = run({ version: "1.1.0", latest: "1.0.0", versions: ["1.0.0", "1.1.0"] });
    expect(r.status).toBe(1);
    expect(r.publishes).toEqual([]);
    expect(r.log).toContain("npm dist-tag add gradescope-mcp@1.1.0 latest");
  });
});

