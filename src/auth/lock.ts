/**
 * Cross-process lock for sign-in work. Several MCP server processes (one per AI app
 * window) share one credentials file, and only the lock holder may log in or rewrite it.
 *
 * The lock is a directory made with mkdir (atomic everywhere) holding owner.json with
 * the owner's pid. A lock is stale when its owner process is gone, or when it has no
 * readable owner for longer than a few seconds (the owner crashed between mkdir and the
 * write). Stale locks are removed under a short-lived guard directory so two contenders
 * can never both delete a lock and one delete the other's fresh one.
 * Unlike Brightspace's lock, contenders wait: after another process finishes logging in,
 * a waiter adopts the new cookies instead of failing.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GradescopeError } from "../utils/errors.js";

export const LOCK_WAIT_MS = 30_000;
const POLL_MS = 100;
const NO_OWNER_GRACE_MS = 5_000;
const GUARD_MAX_AGE_MS = 5_000;

export const lockOps = {
  isDead(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return false;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ESRCH";
    }
  },
};

export class AuthInProgressError extends GradescopeError {
  constructor() {
    super(
      "AUTH_IN_PROGRESS",
      "Another Gradescope sign-in is still running on this computer. Wait a few seconds and try again.",
      undefined,
      "Retry in a few seconds. Do not sign out to recover from this."
    );
    this.name = "AuthInProgressError";
  }
}

interface Owner {
  pid: number;
  nonce: string;
}

async function readOwner(lock: string): Promise<Owner | null> {
  try {
    const o = JSON.parse(await readFile(join(lock, "owner.json"), "utf8"));
    if (Number.isSafeInteger(o.pid) && o.pid > 0 && typeof o.nonce === "string") return o;
  } catch {
    /* no readable owner */
  }
  return null;
}

async function ageMs(path: string): Promise<number | null> {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}

async function tryCreate(lock: string, owner: Owner): Promise<boolean> {
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
  try {
    await writeFile(join(lock, "owner.json"), JSON.stringify(owner), { mode: 0o600 });
  } catch (err) {
    await rmdir(lock).catch(() => {});
    throw err;
  }
  return true;
}

async function removeLock(lock: string): Promise<void> {
  await unlink(join(lock, "owner.json")).catch(() => {});
  await rmdir(lock).catch(() => {});
}

/** Remove the lock if, and only if, it is still the same stale lock we looked at. */
async function reclaimIfStale(lock: string): Promise<void> {
  const seen = await readOwner(lock);
  const stale = seen
    ? lockOps.isDead(seen.pid)
    : ((await ageMs(lock)) ?? 0) > NO_OWNER_GRACE_MS;
  if (!stale) return;

  const guard = `${lock}.reclaim`;
  try {
    await mkdir(guard, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    if (((await ageMs(guard)) ?? 0) > GUARD_MAX_AGE_MS) await rmdir(guard).catch(() => {});
    return;
  }
  try {
    const now = await readOwner(lock);
    if (now?.nonce === seen?.nonce && (now ? lockOps.isDead(now.pid) : true)) {
      await removeLock(lock);
    }
  } finally {
    await rmdir(guard).catch(() => {});
  }
}

/**
 * Run `fn` while holding the lock at `lockPath`. Waits up to `waitMs` for another
 * holder, recovering a stale lock, then throws AUTH_IN_PROGRESS.
 */
export async function withLock<T>(
  lockPath: string,
  waitMs: number | undefined,
  fn: () => Promise<T>
): Promise<T> {
  waitMs ??= LOCK_WAIT_MS;
  await mkdir(join(lockPath, ".."), { recursive: true, mode: 0o700 });
  const owner: Owner = { pid: process.pid, nonce: randomUUID() };
  const deadline = Date.now() + waitMs;
  while (!(await tryCreate(lockPath, owner))) {
    await reclaimIfStale(lockPath);
    if (Date.now() >= deadline) throw new AuthInProgressError();
    await sleep(POLL_MS);
  }
  try {
    return await fn();
  } finally {
    if ((await readOwner(lockPath))?.nonce === owner.nonce) await removeLock(lockPath);
  }
}
