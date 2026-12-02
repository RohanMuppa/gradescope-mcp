/**
 * Turns remote strings into safe single path components.
 */

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// eslint-disable-next-line no-control-regex
const BAD = /[<>:"/\\|?*\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g;

export function safeName(input: string, fallback = "Untitled", maxLength = 100): string {
  let s = input.normalize("NFC").replace(BAD, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/\.{2,}/g, ".").replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  if (RESERVED.test(s)) s = `${s}_`;
  if (s.length > maxLength) s = s.slice(0, maxLength).trim();
  return s || fallback;
}

/** `name`, or `name (2)`, `name (3)` when taken (case-insensitive). */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
