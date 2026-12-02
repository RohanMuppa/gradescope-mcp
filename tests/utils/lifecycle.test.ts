import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { idleMsFromEnv, startLifecycle } from "../../src/utils/lifecycle.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(extra: Partial<Parameters<typeof startLifecycle>[0]> = {}) {
  const stdin = new EventEmitter();
  const onIdle = vi.fn();
  const onExit = vi.fn();
  const life = startLifecycle({
    stdin,
    parentPid: 100,
    currentParentPid: () => 100,
    isAlive: () => true,
    idleMs: 60_000,
    onIdle,
    onExit,
    ...extra,
  });
  return { stdin, onIdle, onExit, life };
}

describe("startLifecycle", () => {
  it("exits once when stdin closes", () => {
    const { stdin, onExit } = setup();
    stdin.emit("end");
    stdin.emit("close");
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith("stdin closed");
  });

  it("exits when the parent pid changes (reparented to init)", () => {
    let ppid = 100;
    const { onExit } = setup({ currentParentPid: () => ppid });
    vi.advanceTimersByTime(20_000);
    expect(onExit).not.toHaveBeenCalled();
    ppid = 1;
    vi.advanceTimersByTime(5_000);
    expect(onExit).toHaveBeenCalledWith("parent process is gone");
  });

  it("exits when the parent process no longer exists", () => {
    let alive = true;
    const { onExit } = setup({ isAlive: () => alive });
    alive = false;
    vi.advanceTimersByTime(5_000);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("drops state after idle, and requests push the idle clock back", () => {
    const { onIdle, onExit, life } = setup();
    vi.advanceTimersByTime(50_000);
    life.touch();
    vi.advanceTimersByTime(50_000);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();
  });

  it("stop() cancels every timer", () => {
    const { onIdle, onExit, life } = setup({ isAlive: () => false });
    life.stop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(onIdle).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });
});

describe("idleMsFromEnv", () => {
  it("defaults to 10 minutes and honours GRADESCOPE_MCP_IDLE_SECONDS", () => {
    expect(idleMsFromEnv({})).toBe(600_000);
    expect(idleMsFromEnv({ GRADESCOPE_MCP_IDLE_SECONDS: "30" })).toBe(30_000);
    expect(idleMsFromEnv({ GRADESCOPE_MCP_IDLE_SECONDS: "junk" })).toBe(600_000);
  });
});
