import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { isNewer } from "../../.github/scripts/semver-newer.mjs";

describe("semver-newer", () => {
  it.each([
    ["1.0.1", "1.0.0", true],
    ["1.10.0", "1.9.0", true],
    ["2.0.0", "1.99.99", true],
    ["1.0.0", "1.0.0", false],
    ["1.0.0", "1.0.1", false],
  ])("%s newer than %s is %s", (a, b, expected) => {
    expect(isNewer(a, b)).toBe(expected);
  });

  it("treats the npm placeholder 0.0.0-stage as older than every release", () => {
    expect(isNewer("1.0.0", "0.0.0-stage")).toBe(true);
    expect(isNewer("0.0.0-stage", "1.0.0")).toBe(false);
    expect(isNewer("0.0.0", "0.0.0-stage")).toBe(true);
  });

  it("orders prereleases below their release and by identifier", () => {
    expect(isNewer("1.1.0", "1.1.0-rc.1")).toBe(true);
    expect(isNewer("1.1.0-rc.1", "1.1.0")).toBe(false);
    expect(isNewer("1.1.0-rc.10", "1.1.0-rc.2")).toBe(true);
    expect(isNewer("1.1.0-rc.1", "1.1.0-beta.5")).toBe(true);
    expect(isNewer("1.1.0-rc.1.1", "1.1.0-rc.1")).toBe(true);
    expect(isNewer("1.1.0-1", "1.1.0-alpha")).toBe(false);
  });

  it("ignores build metadata", () => {
    expect(isNewer("1.0.0+b2", "1.0.0+b1")).toBe(false);
  });
});
