// What: pure logic for Project Tidy — project recency, the target order, the
// next single reorder move, and the stale-project filter.
//
// Why: bb's New thread project dropdown follows bb's own project order, which
// starts as creation order and never changes on its own. Sorting that order by
// recent use once a day keeps live projects at the top.
//
// Design notes:
// - A project's activity is the newest of its own createdAt and its threads'
//   updatedAt (archived threads included). Counting createdAt puts a project
//   you just added at the top before it has any threads.
// - bb's reorder call moves one project between two neighbours and returns the
//   new order, so `nextMove` places one project at a time against the order bb
//   reports. A sorted list makes no calls.
//
// Gotchas: thread updatedAt also moves when a thread is read or renamed. That
// is fine here: opening a thread counts as using its project.

export interface ProjectInfo {
  id: string;
  name: string;
  createdAt: number;
}

export interface ThreadInfo {
  projectId: string;
  updatedAt: number;
}

export interface ProjectActivity {
  lastActivityAt: number;
  threadCount: number;
}

export function projectActivity(
  projects: readonly ProjectInfo[],
  threads: readonly ThreadInfo[],
): Map<string, ProjectActivity> {
  const activity = new Map<string, ProjectActivity>(
    projects.map((project) => [project.id, { lastActivityAt: project.createdAt, threadCount: 0 }]),
  );
  for (const thread of threads) {
    const entry = activity.get(thread.projectId);
    if (!entry) continue;
    entry.threadCount += 1;
    entry.lastActivityAt = Math.max(entry.lastActivityAt, thread.updatedAt);
  }
  return activity;
}

const byName = (left: ProjectInfo, right: ProjectInfo) =>
  left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) || left.id.localeCompare(right.id);

/** Most recently used first; ties by name. */
export function desiredOrder(
  projects: readonly ProjectInfo[],
  activity: ReadonlyMap<string, ProjectActivity>,
): string[] {
  const at = (project: ProjectInfo) => activity.get(project.id)?.lastActivityAt ?? 0;
  return [...projects].sort((left, right) => at(right) - at(left) || byName(left, right)).map((project) => project.id);
}

export interface ReorderMove {
  projectId: string;
  previousProjectId: string | null;
  nextProjectId: string | null;
}

/**
 * The first move that brings `current` closer to `desired`, or null when they
 * match. Both name the same ids; the move's neighbours are adjacent in `current`.
 */
export function nextMove(current: readonly string[], desired: readonly string[]): ReorderMove | null {
  for (let index = 0; index < desired.length; index += 1) {
    const projectId = desired[index]!;
    if (current[index] === projectId) continue;
    return {
      projectId,
      previousProjectId: index === 0 ? null : current[index - 1]!,
      nextProjectId: current[index] ?? null,
    };
  }
  return null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

export function isStale(activity: ProjectActivity | undefined, now: number, staleAfterDays: number): boolean {
  return (activity?.lastActivityAt ?? 0) < now - staleAfterDays * DAY_MS;
}
