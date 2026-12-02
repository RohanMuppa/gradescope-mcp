/**
 * Small HTML helpers shared by the parsers.
 */

import * as cheerio from "cheerio";

/** JSON from `<div data-react-class="Name" data-react-props="...">`, or null if absent or malformed. */
export function reactProps(html: string, component: string, index = 0): Record<string, unknown> | null {
  const $ = cheerio.load(html);
  const el = $(`[data-react-class="${component}"]`).eq(index);
  const raw = el.attr("data-react-props");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The page's CSRF token, needed by every write. */
export function csrfToken(html: string): string | undefined {
  const $ = cheerio.load(html);
  return $('meta[name="csrf-token"]').attr("content") || $('input[name="authenticity_token"]').attr("value") || undefined;
}
