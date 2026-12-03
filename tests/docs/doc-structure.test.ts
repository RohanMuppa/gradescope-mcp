/**
 * Doc structure. Fails `npm run test:run` (and so CI) when the docs stop being something a reader can follow:
 * a link or anchor points at nothing, a doc names a path that is gone, a page read in full every time grows
 * past its word limit, CHANGELOG.md has no entry for the package version, a docs page is unreachable from
 * AGENTS.md, CLAUDE.md stops importing AGENTS.md, a page does not name its reader, llms.txt stops being a
 * short index, or a real maintainer email or school name leaks into the tree.
 */

import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const WORD_LIMITS: Record<string, number> = {
  "LLMs.md": 1000,
  "AGENTS.md": 1000,
  "README.md": 800,
};

/**
 * Pages another change adds. Links and paths to these are not checked until they exist.
 * Remove an entry once its page is on main.
 */
const PENDING: string[] = ["src/fresh-user.ts"];

const LLMS_TXT_WORD_LIMIT = 250;

/** Pages whose first paragraph after the title must start with "For ", naming who the page is for. */
const NAMES_ITS_READER = (file: string) =>
  file === "README.md" || file === "LLMs.md" || file === "AGENTS.md" || file.startsWith("docs/");

/** Claims that stopped being true. A doc that makes one again misleads its reader. */
const STALE_CLAIMS = [/not (?:yet )?(?:published )?on npm/i, /\.env\.example/];

const LINE_LIMIT = 500;
const LINE_LIMITED = (file: string) =>
  file === "LLMs.md" || file === "AGENTS.md" || file.startsWith("docs/reference/") || file.startsWith("docs/internals/");

const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");
const exists = (relative: string) => fs.existsSync(path.join(ROOT, relative));
const pending = (relative: string) => PENDING.some((p) => relative === p || relative.startsWith(`${p}/`));

function docFiles(): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) visit(relative);
      else if (entry.name.endsWith(".md")) out.push(relative);
    }
  };
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) out.push(entry.name);
  }
  visit("docs");
  return out.sort();
}

function withoutFences(text: string): string {
  let inFence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return "";
      }
      return inFence ? "" : line;
    })
    .join("\n");
}

const withoutInlineCode = (text: string) => text.replace(/`[^`\n]*`/g, "``");

function slug(heading: string): string {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");
}

function anchors(file: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const line of withoutFences(read(file)).split("\n")) {
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const base = slug(match[1]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    out.add(count === 0 ? base : `${base}-${count}`);
  }
  return out;
}

describe("docs can be followed", () => {
  const files = docFiles();

  it("finds the docs it is meant to guard", () => {
    for (const expected of ["README.md", "LLMs.md", "AGENTS.md", "docs/sign-in.md", "docs/reference/tools.md"]) {
      expect(files).toContain(expected);
    }
  });

  it("has no relative link or #anchor that points at nothing", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const file of files) {
      const text = withoutInlineCode(withoutFences(read(file)));
      for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const target = match[1];
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        const [rawPath, anchor] = target.split("#");
        const targetFile =
          rawPath === ""
            ? file
            : path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURIComponent(rawPath)));
        if (pending(targetFile)) continue;
        checked += 1;
        if (!exists(targetFile)) {
          problems.push(`${file}: link to "${target}" but ${targetFile} does not exist`);
          continue;
        }
        if (anchor && targetFile.endsWith(".md") && !anchors(targetFile).has(anchor.toLowerCase())) {
          problems.push(`${file}: link to "${target}" but ${targetFile} has no heading with the anchor #${anchor}`);
        }
      }
    }
    expect(checked, "no relative links found: the link scan is broken").toBeGreaterThan(20);
    expect(problems, "fix the link, or restore the heading it points at").toEqual([]);
  });

  it("names no source, test or script path that is gone", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const file of files) {
      if (file === "CHANGELOG.md") continue;
      for (const match of withoutFences(read(file)).matchAll(/`((?:src|tests|scripts|\.github)\/[A-Za-z0-9_.\/-]+)`/g)) {
        const named = match[1].replace(/\/$/, "");
        if (pending(named)) continue;
        checked += 1;
        if (!exists(named)) problems.push(`${file}: names \`${match[1]}\`, which does not exist`);
      }
    }
    expect(checked, "no paths found: the path scan is broken").toBeGreaterThan(20);
    expect(problems, "update the doc to the file's new name, or remove the mention").toEqual([]);
  });

  it("keeps the pages that are read in full every time short", () => {
    const problems: string[] = [];
    for (const [file, limit] of Object.entries(WORD_LIMITS)) {
      const words = read(file).split(/\s+/).filter(Boolean).length;
      if (words > limit) {
        problems.push(`${file} is ${words} words; the limit is ${limit}. Move detail to docs/ and link to it.`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("keeps reference, internals and agent pages in lines short enough to scan", () => {
    const problems: string[] = [];
    for (const file of files.filter(LINE_LIMITED)) {
      read(file)
        .split("\n")
        .forEach((line, index) => {
          if (line.length > LINE_LIMIT) problems.push(`${file}:${index + 1} is ${line.length} characters; the limit is ${LINE_LIMIT}.`);
        });
    }
    expect(problems).toEqual([]);
  });

  it("names its reader in the first line after the title", () => {
    const problems: string[] = [];
    for (const file of files.filter(NAMES_ITS_READER)) {
      const lines = read(file).split("\n");
      const title = lines.findIndex((line) => line.startsWith("# "));
      const first = lines
        .slice(title + 1)
        .find((line) => line.trim() !== "" && !line.startsWith("[![") && !line.startsWith(">"));
      if (!first?.startsWith("For ")) problems.push(`${file}: the first line after the title is "${first ?? ""}"`);
    }
    expect(problems, 'start the page with a line such as "For anyone changing the code."').toEqual([]);
  });

  it("keeps llms.txt a short index that sends installers to LLMs.md", () => {
    const text = read("llms.txt");
    const words = text.split(/\s+/).filter(Boolean).length;
    expect(words, `llms.txt is ${words} words; the limit is ${LLMS_TXT_WORD_LIMIT}`).toBeLessThanOrEqual(LLMS_TXT_WORD_LIMIT);
    expect(text).toContain("/main/LLMs.md");
    expect(text, "install steps live only in LLMs.md").not.toMatch(/\bnpx\b/);
  });

  it("makes no claim that stopped being true", () => {
    const problems: string[] = [];
    for (const file of [...files.filter((f) => f !== "CHANGELOG.md"), "llms.txt"]) {
      for (const claim of STALE_CLAIMS) if (claim.test(read(file))) problems.push(`${file} matches ${claim}`);
    }
    expect(problems).toEqual([]);
  });

  it("has a CHANGELOG.md entry for the version in package.json", () => {
    const version = JSON.parse(read("package.json")).version as string;
    const headings = read("CHANGELOG.md").split("\n").filter((line) => line.startsWith("## "));
    expect(
      headings.some((line) => line === `## ${version}` || line.startsWith(`## ${version} `)),
      `CHANGELOG.md has no "## ${version}" section. Add one at the top.`
    ).toBe(true);
  });

  it("can reach every page under docs/ from AGENTS.md", () => {
    const agents = read("AGENTS.md");
    const orphans = files
      .filter((file) => file.startsWith("docs/"))
      .filter((file) => !agents.includes(file) && !agents.includes(`${path.posix.dirname(file)}/\``));
    expect(orphans, "name each new page in AGENTS.md").toEqual([]);
  });

  it("gives every agent the same rules: CLAUDE.md imports AGENTS.md", () => {
    expect(read("CLAUDE.md").trim()).toBe("@AGENTS.md");
  });

  it("keeps the package version, the server version and the lockfile in step", () => {
    const version = JSON.parse(read("package.json")).version as string;
    expect(JSON.parse(read("package-lock.json")).version).toBe(version);
    expect(read("src/mcp/server.ts")).toContain(`version: "${version}"`);
  });

  it("contains no real maintainer email or school name", () => {
    const banned = [new RegExp(["pur", "due"].join(""), "i"), new RegExp(["@gm", "ail\\.com"].join(""), "i")];
    const problems: string[] = [];
    const visit = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        if ([".git", ".claude", "node_modules", "build", "coverage"].includes(entry.name)) continue;
        const relative = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) visit(relative);
        else if (/\.(md|txt|ts|json|example)$/.test(entry.name) && entry.name !== "package-lock.json") {
          const text = read(relative);
          for (const pattern of banned) if (pattern.test(text)) problems.push(`${relative} matches ${pattern}`);
        }
      }
    };
    visit("");
    expect(problems, "use you@school.edu, jdoe and Example University in examples").toEqual([]);
  });
});
