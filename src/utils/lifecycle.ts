/**
 * Keeps idle server processes from piling up. Each AI app window starts its own stdio
 * server, and some apps leave it running after they close.
 *  - stdin closed: the app is gone, exit.
 *  - parent process gone (checked every few seconds): orphaned, exit.
 *  - no request for a while: drop the in-memory session and cache, keep running.
 */

export const DEFAULT_IDLE_MS = 10 * 60_000;
export const ORPHAN_CHECK_MS = 5_000;

export interface LifecycleOptions {
  stdin: { once: (event: string, cb: () => void) => unknown };
  /** The parent pid when the server started. */
  parentPid: number;
  currentParentPid?: () => number;
  isAlive?: (pid: number) => boolean;
  idleMs?: number;
  orphanCheckMs?: number;
  onIdle: () => void;
  onExit: (reason: string) => void;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function idleMsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const seconds = Number(env.GRADESCOPE_MCP_IDLE_SECONDS);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_IDLE_MS;
}

/** Returns `touch` (call on every request) and `stop`. */
export function startLifecycle(opts: LifecycleOptions): { touch: () => void; stop: () => void } {
  const currentParentPid = opts.currentParentPid ?? (() => process.ppid);
  const isAlive = opts.isAlive ?? pidAlive;
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
  let exited = false;
  let idleTimer: NodeJS.Timeout | undefined;

  const exit = (reason: string) => {
    if (exited) return;
    exited = true;
    stop();
    opts.onExit(reason);
  };

  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(opts.onIdle, idleMs);
    idleTimer.unref();
  };

  opts.stdin.once("end", () => exit("stdin closed"));
  opts.stdin.once("close", () => exit("stdin closed"));

  const orphanTimer = setInterval(() => {
    if (currentParentPid() !== opts.parentPid || !isAlive(opts.parentPid)) {
      exit("parent process is gone");
    }
  }, opts.orphanCheckMs ?? ORPHAN_CHECK_MS);
  orphanTimer.unref();

  function stop() {
    clearTimeout(idleTimer);
    clearInterval(orphanTimer);
  }

  touch();
  return { touch, stop };
}
