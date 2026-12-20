// Behaviour tests for server.ts on the SDK's fake plugin host: the reorder
// moves bb's order into recency order, and delete only removes listed projects.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin, { type ProjectsOverview } from "./server.ts";

type DeleteResult = { deleted: { id: string; name: string }[]; failed: { id: string }[] };

interface FakeProject {
  id: string;
  name: string;
  kind: string;
  createdAt: number;
}

function setup() {
  let order: FakeProject[] = [
    { id: "personal", name: "Personal", kind: "personal", createdAt: 0 },
    { id: "a", name: "alpha", kind: "standard", createdAt: 1 },
    { id: "b", name: "bravo", kind: "standard", createdAt: 2 },
    { id: "c", name: "charlie", kind: "standard", createdAt: 3 },
  ];
  const now = Date.now();
  const threads = [
    { projectId: "c", updatedAt: now, archived: false },
    { projectId: "a", updatedAt: now - 1000, archived: true },
  ];
  const deleted: string[] = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: "project-tidy",
    sdk: {
      projects: {
        list: async () => order,
        reorder: async ({
          projectId,
          previousProjectId,
          nextProjectId,
        }: {
          projectId: string;
          previousProjectId: string | null;
          nextProjectId: string | null;
        }) => {
          const moving = order.find((project) => project.id === projectId)!;
          const rest = order.filter((project) => project.id !== projectId);
          const at = nextProjectId === null ? rest.length : rest.findIndex((project) => project.id === nextProjectId);
          if (previousProjectId !== null) assert.equal(rest[at - 1]?.id, previousProjectId);
          rest.splice(at, 0, moving);
          order = rest;
          return order;
        },
        delete: async ({ projectId }: { projectId: string }) => {
          deleted.push(projectId);
          order = order.filter((project) => project.id !== projectId);
          return { ok: true };
        },
      },
      threads: {
        list: async ({ archived, offset = 0 }: { archived: boolean; offset?: number }) =>
          offset > 0 ? [] : threads.filter((thread) => thread.archived === archived),
      },
    } as never,
  });
  return { bb, harness, deleted, ids: () => order.map((project) => project.id) };
}

test("the daily schedule sorts projects by recent activity, leaving the personal project alone", async () => {
  const { bb, harness, ids } = setup();
  await plugin(bb);
  await harness.behavior.runSchedule("daily-reorder");
  assert.deepEqual(
    ids().filter((id) => id !== "personal"),
    ["c", "a", "b"],
  );
  const overview = (await harness.behavior.callRpc("list_projects", null)) as ProjectsOverview;
  assert.equal(overview.lastReorder?.error, null);
  assert.ok((overview.lastReorder?.moved ?? 0) > 0);
  assert.deepEqual(
    overview.projects.map((project) => [project.id, project.stale]),
    [
      ["c", false],
      ["a", false],
      ["b", true],
    ],
  );
  await harness.lifecycle.dispose();
});

test("delete needs the confirmation and skips unknown or personal ids", async () => {
  const { bb, harness, deleted } = setup();
  await plugin(bb);
  await assert.rejects(harness.behavior.callRpc("delete_projects", { projectIds: ["b"], confirmation: "yes" }));
  assert.deepEqual(deleted, []);
  const result = (await harness.behavior.callRpc("delete_projects", {
    projectIds: ["b", "personal", "missing"],
    confirmation: "delete",
  })) as DeleteResult;
  assert.deepEqual(deleted, ["b"]);
  assert.deepEqual(result.deleted, [{ id: "b", name: "bravo" }]);
  assert.deepEqual(
    result.failed.map((entry) => entry.id),
    ["personal", "missing"],
  );
  await harness.lifecycle.dispose();
});

test("the CLI lists stale projects and cannot delete", async () => {
  const { bb, harness } = setup();
  await plugin(bb);
  const listed = await harness.behavior.runCli(["list", "--stale", "--json"]);
  assert.deepEqual(
    JSON.parse(listed.stdout).map((row: { id: string }) => row.id),
    ["b"],
  );
  assert.equal((await harness.behavior.runCli(["delete", "b"])).exitCode, 1);
  await harness.lifecycle.dispose();
});
