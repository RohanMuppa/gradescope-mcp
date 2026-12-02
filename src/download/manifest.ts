/**
 * State file `.gradescope-sync.json` in the download root. Keyed by Gradescope ids, never by names, so
 * renamed assignments keep their folder. Stores size and mtime of every file we wrote, which is how an
 * edited file is told apart from an untouched one.
 */

import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type ArtifactKind = "assignment_pdf" | "submission" | "graded_copy" | "score_and_rubric" | "autograder";

export const ALL_KINDS: ArtifactKind[] = ["assignment_pdf", "submission", "graded_copy", "score_and_rubric", "autograder"];

export interface SavedFile {
  /** Path relative to the root. */
  path: string;
  size: number;
  mtimeMs: number;
}

export interface AssignmentState {
  folder: string;
  name: string;
  fingerprint: string;
  artifacts: Partial<Record<ArtifactKind, SavedFile[]>>;
  pending: Partial<Record<ArtifactKind, string>>;
  unavailable: Partial<Record<ArtifactKind, { reason: string; at: number }>>;
}

export interface CourseState {
  term: string;
  folder: string;
  assignments: Record<string, AssignmentState>;
}

export interface Manifest {
  version: 1;
  courses: Record<string, CourseState>;
}

export const MANIFEST_FILE = ".gradescope-sync.json";

export async function loadManifest(root: string): Promise<Manifest> {
  try {
    const parsed = JSON.parse(await readFile(join(root, MANIFEST_FILE), "utf8")) as Manifest;
    if (parsed.version === 1 && parsed.courses) return parsed;
  } catch {
    // missing or unreadable: start fresh
  }
  return { version: 1, courses: {} };
}

export async function saveManifest(root: string, manifest: Manifest): Promise<void> {
  const target = join(root, MANIFEST_FILE);
  const tmp = `${target}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  await rename(tmp, target);
}

/** True when the file is still exactly what we wrote. */
export async function untouched(root: string, saved: SavedFile): Promise<boolean> {
  try {
    const s = await stat(join(root, saved.path));
    return s.size === saved.size && Math.abs(s.mtimeMs - saved.mtimeMs) < 2;
  } catch {
    return false;
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
