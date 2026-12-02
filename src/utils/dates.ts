/**
 * Date helpers for staff writes. Gradescope stores local wall-clock times plus a course time zone.
 */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const WITH_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;

function partsInZone(ms: number, timeZone: string): Record<string, number> {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** The instant (ms since epoch) at which the wall clock in `timeZone` reads the given local time. */
function zonedWallClockToMs(local: RegExpExecArray, timeZone: string): number {
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(local[i] ?? 0));
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = partsInZone(guess, timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += asUtc - shown;
  }
  return guess;
}

/**
 * Parse a user-supplied date. Input with a Z or numeric offset is exact. Input without one is read as
 * wall-clock time in `timeZone`. Returns null when the text is not a date.
 */
export function parseInstant(input: string, timeZone: string): number | null {
  const text = input.trim();
  if (WITH_OFFSET.test(text)) {
    const ms = Date.parse(text.replace(" ", "T"));
    return Number.isNaN(ms) ? null : ms;
  }
  const m = LOCAL.exec(text);
  if (!m) return null;
  try {
    return zonedWallClockToMs(m, timeZone);
  } catch {
    return null;
  }
}

/** "2026-10-01T23:59" in the given zone for an instant. */
export function formatLocal(ms: number, timeZone: string): string {
  const p = partsInZone(ms, timeZone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

export function formatUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}
