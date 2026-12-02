import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withLock } from "../../src/auth/lock.js";

let dir: string;
let lock: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gslock-"));
  lock = join(dir, ".auth.lock");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function deadPid(): number {
  const r = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]);
  return Number(r.stdout.toString());
}

describe("withLock", () => {
  it("runs holders one at a time", async () => {
    let active = 0;
    let peak = 0;
    const work = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 30));
      active--;
    };
    await Promise.all([1, 2, 3, 4].map(() => withLock(lock, 10_000, work)));
    expect(peak).toBe(1);
  });

  it("releases the lock when the work throws", async () => {
    await expect(withLock(lock, 1000, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(withLock(lock, 200, async () => "ok")).resolves.toBe("ok");
  });

  it("gives up with AUTH_IN_PROGRESS while a live process holds it", async () => {
    await mkdir(lock);
    await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, nonce: "other" }));
    await expect(withLock(lock, 300, async () => "never")).rejects.toMatchObject({
      code: "AUTH_IN_PROGRESS",
    });
  });

  it("recovers a lock whose owner process is dead", async () => {
    await mkdir(lock);
    await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: deadPid(), nonce: "ghost" }));
    await expect(withLock(lock, 2000, async () => "recovered")).resolves.toBe("recovered");
  });

  it("recovers an old lock with no owner file, but waits for a fresh one", async () => {
    await mkdir(lock);
    await expect(withLock(lock, 300, async () => "x")).rejects.toMatchObject({ code: "AUTH_IN_PROGRESS" });
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    await expect(withLock(lock, 2000, async () => "recovered")).resolves.toBe("recovered");
  });

  it("many contenders over one stale lock still exclude each other", async () => {
    await mkdir(lock);
    await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: deadPid(), nonce: "ghost" }));
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        withLock(lock, 10_000, async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 10));
          active--;
        })
      )
    );
    expect(peak).toBe(1);
  });
});
