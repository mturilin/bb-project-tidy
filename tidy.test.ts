// Unit tests for tidy.ts. Run with `npm test` (Node's built-in runner and type stripping).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, desiredOrder, isStale, nextMove, projectActivity, type ProjectInfo } from "./tidy.ts";

const projects: ProjectInfo[] = [
  { id: "old", name: "old", createdAt: 1 },
  { id: "busy", name: "busy", createdAt: 2 },
  { id: "fresh", name: "Fresh", createdAt: 500 },
  { id: "empty", name: "Empty", createdAt: 1 },
];
const activity = projectActivity(projects, [
  { projectId: "busy", updatedAt: 300 },
  { projectId: "busy", updatedAt: 900 },
  { projectId: "old", updatedAt: 10 },
  { projectId: "gone", updatedAt: 999 },
]);

test("activity is the newest thread or the project's creation", () => {
  assert.deepEqual(Object.fromEntries(activity), {
    old: { lastActivityAt: 10, threadCount: 1 },
    busy: { lastActivityAt: 900, threadCount: 2 },
    fresh: { lastActivityAt: 500, threadCount: 0 },
    empty: { lastActivityAt: 1, threadCount: 0 },
  });
});

test("desired order is most recent first, ties by name", () => {
  assert.deepEqual(desiredOrder(projects, activity), ["busy", "fresh", "old", "empty"]);
});

function applyMoves(start: string[], desired: string[]) {
  let current = [...start];
  let moves = 0;
  for (let move = nextMove(current, desired); move; move = nextMove(current, desired)) {
    const without = current.filter((id) => id !== move.projectId);
    const at = move.nextProjectId === null ? without.length : without.indexOf(move.nextProjectId);
    if (move.previousProjectId !== null) assert.equal(without[at - 1], move.previousProjectId);
    without.splice(at, 0, move.projectId);
    current = without;
    moves += 1;
    assert.ok(moves <= desired.length, "too many moves");
  }
  return { current, moves };
}

test("moves converge on the desired order with adjacent neighbours", () => {
  const desired = ["e", "a", "c", "b", "d"];
  const { current, moves } = applyMoves(["a", "b", "c", "d", "e"], desired);
  assert.deepEqual(current, desired);
  assert.ok(moves <= 4);
});

test("a sorted list needs no move", () => {
  assert.equal(nextMove(["a", "b"], ["a", "b"]), null);
});

test("stale means no activity within the cutoff", () => {
  const now = 100 * DAY_MS;
  assert.equal(isStale({ lastActivityAt: now - 31 * DAY_MS, threadCount: 1 }, now, 30), true);
  assert.equal(isStale({ lastActivityAt: now - 29 * DAY_MS, threadCount: 1 }, now, 30), false);
  assert.equal(isStale(undefined, now, 30), true);
});
