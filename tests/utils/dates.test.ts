import { describe, expect, it } from "vitest";
import { formatLocal, formatUtc, parseInstant } from "../../src/utils/dates.js";

describe("dates", () => {
  it("reads wall-clock time in the zone, across daylight saving", () => {
    expect(formatUtc(parseInstant("2026-07-01T12:00", "America/New_York")!)).toBe("2026-07-01T16:00:00Z");
    expect(formatUtc(parseInstant("2026-12-01T12:00", "America/New_York")!)).toBe("2026-12-01T17:00:00Z");
    expect(formatUtc(parseInstant("2026-12-01T12:00", "Asia/Kolkata")!)).toBe("2026-12-01T06:30:00Z");
  });

  it("exact instants keep their offset", () => {
    expect(formatUtc(parseInstant("2026-10-02T03:59:00Z", "America/New_York")!)).toBe("2026-10-02T03:59:00Z");
    expect(formatUtc(parseInstant("2026-10-01T23:59:00-04:00", "UTC")!)).toBe("2026-10-02T03:59:00Z");
  });

  it("formats an instant back to local wall-clock time", () => {
    expect(formatLocal(Date.parse("2026-10-02T03:59:00Z"), "America/New_York")).toBe("2026-10-01T23:59");
  });

  it("rejects text that is not a date", () => {
    expect(parseInstant("next friday", "UTC")).toBeNull();
    expect(parseInstant("2026-13-45", "UTC")).toBeNull();
  });
});
