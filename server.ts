// What: Project Tidy's backend — a daily job that reorders bb's projects by
// recent use, plus the RPCs and CLI behind the "Remove old projects" section.
//
// Why: bb's New thread project dropdown follows bb's project order, which is
// creation order and fills up with projects nobody has opened in months.
//
// Design notes:
// - The reorder runs on a cron schedule at the configured hour (server-local
//   time); a missed run catches up once. It also runs from "Reorder now" and
//   `bb project-tidy reorder`. Each run reads the order bb reports and moves
//   only projects that are out of place.
// - Deleting is UI-only and needs the literal confirmation "delete". The CLI
//   lists stale projects but cannot delete, so an agent cannot remove projects.
// - The personal project is never listed, moved, or deleted.
//
// Gotchas:
// - Settings are read once per load; bb reloads the plugin after a change.
// - Deleting a project deletes all its threads, and bb tears down their
//   worktrees. There is no undo.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { desiredOrder, isStale, nextMove, projectActivity, type ProjectInfo, type ThreadInfo } from "./tidy.ts";

const projectRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  lastActivityAt: z.number(),
  threadCount: z.number(),
  stale: z.boolean(),
});
export type ProjectRow = z.infer<typeof projectRowSchema>;

const reorderRunSchema = z.object({
  at: z.number(),
  moved: z.number(),
  error: z.string().nullable(),
});
export type ReorderRun = z.infer<typeof reorderRunSchema>;

const overviewSchema = z.object({
  projects: z.array(projectRowSchema),
  staleAfterDays: z.number(),
  reorderEnabled: z.boolean(),
  reorderHour: z.number(),
  lastReorder: reorderRunSchema.nullable(),
});
export type ProjectsOverview = z.infer<typeof overviewSchema>;

export const rpcContract = defineRpcContract({
  list_projects: {
    input: z.null(),
    output: overviewSchema,
  },
  reorder_now: {
    input: z.null(),
    output: reorderRunSchema,
  },
  delete_projects: {
    input: z.object({
      projectIds: z.array(z.string().min(1)).min(1).max(100),
      confirmation: z.literal("delete"),
    }),
    output: z.object({
      deleted: z.array(z.object({ id: z.string(), name: z.string() })),
      failed: z.array(z.object({ id: z.string(), name: z.string(), error: z.string() })),
    }),
  },
});

export const PROJECTS_CHANGED = "projects-changed";
const LAST_REORDER_KEY = "last-reorder";
const PAGE = 200;

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    reorderEnabled: {
      type: "boolean",
      label: "Reorder projects daily",
      description: "Sort bb's project list, and the New thread project dropdown, by most recent thread activity.",
      default: true,
    },
    reorderHour: {
      type: "number",
      label: "Reorder at hour (0-23, server time)",
      experimental_schema: z.number().int().min(0).max(23),
      default: 4,
    },
    staleAfterDays: {
      type: "number",
      label: "Old after (days without thread activity)",
      experimental_schema: z.number().int().min(1).max(3650),
      default: 30,
    },
  });
  const { reorderEnabled, reorderHour, staleAfterDays } = await settings.get();

  async function listProjects(): Promise<ProjectInfo[]> {
    const projects = await bb.sdk.projects.list();
    return projects
      .filter((project) => project.kind !== "personal")
      .map((project) => ({ id: project.id, name: project.name, createdAt: project.createdAt }));
  }

  async function listThreads(): Promise<ThreadInfo[]> {
    const threads: ThreadInfo[] = [];
    for (const archived of [false, true]) {
      for (let offset = 0; ; offset += PAGE) {
        const page = await bb.sdk.threads.list({ archived, limit: PAGE, offset });
        for (const thread of page) threads.push({ projectId: thread.projectId, updatedAt: thread.updatedAt });
        if (page.length < PAGE) break;
      }
    }
    return threads;
  }

  async function readActivity() {
    const [projects, threads] = await Promise.all([listProjects(), listThreads()]);
    return { projects, activity: projectActivity(projects, threads) };
  }

  async function reorder(): Promise<ReorderRun> {
    let moved = 0;
    let error: string | null = null;
    try {
      const { projects, activity } = await readActivity();
      const desired = desiredOrder(projects, activity);
      const known = new Set(desired);
      let current = projects.map((project) => project.id);
      // Each call places one project; a list of n needs at most n moves.
      for (let move = nextMove(current, desired); move && moved < desired.length; move = nextMove(current, desired)) {
        const result = await bb.sdk.projects.reorder(move);
        current = result.map((project) => project.id).filter((id) => known.has(id));
        moved += 1;
      }
    } catch (cause) {
      error = message(cause);
    }
    const run: ReorderRun = { at: Date.now(), moved, error };
    await bb.storage.kv.set(LAST_REORDER_KEY, run);
    bb.log.info(`reorder: ${moved} move(s)${error ? `, error: ${error}` : ""}`);
    bb.realtime.publish(PROJECTS_CHANGED, {});
    if (error) throw new Error(error);
    return run;
  }
  let running: Promise<ReorderRun> | null = null;
  /** Overlapping requests share one run. */
  function reorderOnce(): Promise<ReorderRun> {
    running ??= reorder().finally(() => {
      running = null;
    });
    return running;
  }

  async function projectRows(): Promise<ProjectRow[]> {
    const { projects, activity } = await readActivity();
    const now = Date.now();
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return desiredOrder(projects, activity).map((id) => {
      const entry = activity.get(id);
      return {
        id,
        name: names.get(id) ?? id,
        lastActivityAt: entry?.lastActivityAt ?? 0,
        threadCount: entry?.threadCount ?? 0,
        stale: isStale(entry, now, staleAfterDays),
      };
    });
  }

  bb.rpc.register(rpcContract, {
    list_projects: async () => ({
      projects: await projectRows(),
      staleAfterDays,
      reorderEnabled,
      reorderHour,
      lastReorder: (await bb.storage.kv.get<ReorderRun>(LAST_REORDER_KEY)) ?? null,
    }),
    reorder_now: () => reorderOnce(),
    delete_projects: async ({ projectIds }) => {
      // Re-check every id on the server: only existing, non-personal projects go.
      const byId = new Map((await listProjects()).map((project) => [project.id, project]));
      const deleted: { id: string; name: string }[] = [];
      const failed: { id: string; name: string; error: string }[] = [];
      for (const id of new Set(projectIds)) {
        const project = byId.get(id);
        if (!project) {
          failed.push({ id, name: id, error: "No such project" });
          continue;
        }
        try {
          await bb.sdk.projects.delete({ projectId: id });
          deleted.push({ id, name: project.name });
        } catch (cause) {
          failed.push({ id, name: project.name, error: message(cause) });
        }
      }
      bb.log.info(`deleted ${deleted.length} project(s): ${deleted.map((project) => project.name).join(", ")}`);
      bb.realtime.publish(PROJECTS_CHANGED, {});
      return { deleted, failed };
    },
  });

  if (reorderEnabled) bb.background.schedule("daily-reorder", `0 ${reorderHour} * * *`, async () => {
      await reorderOnce();
    });

  const usage = [
    "Usage:",
    "  bb project-tidy list [--stale] [--json]   Projects by recent activity",
    "  bb project-tidy reorder [--json]          Reorder bb's projects now",
  ].join("\n");
  bb.cli.register({
    name: "project-tidy",
    summary: "Sort bb's projects by recent use and list old ones",
    commands: [
      { name: "list", summary: "List projects by recent activity", usage: "bb project-tidy list [--stale] [--json]" },
      {
        name: "reorder",
        summary: "Reorder bb's projects by recent activity now",
        usage: "bb project-tidy reorder [--json]",
      },
    ],
    async run(argv) {
      const json = argv.includes("--json");
      const [command, ...rest] = argv.filter((arg) => arg !== "--json");
      switch (command) {
        case undefined:
        case "help":
        case "--help":
          return { exitCode: 0, stdout: usage };
        case "list": {
          if (rest.some((arg) => arg !== "--stale")) break;
          const rows = (await projectRows()).filter((row) => !rest.includes("--stale") || row.stale);
          const text = rows
            .map((row) => {
              const day = new Date(row.lastActivityAt).toISOString().slice(0, 10);
              const count = String(row.threadCount).padStart(4);
              return `${row.stale ? "old " : "    "}${day}  ${count} threads  ${row.name}  (${row.id})`;
            })
            .join("\n");
          return { exitCode: 0, stdout: json ? JSON.stringify(rows) : text || "No projects." };
        }
        case "reorder": {
          if (rest.length > 0) break;
          try {
            const run = await reorderOnce();
            return { exitCode: 0, stdout: json ? JSON.stringify(run) : `Reordered: ${run.moved} move(s).` };
          } catch (cause) {
            return { exitCode: 1, stderr: `Reorder failed: ${message(cause)}` };
          }
        }
      }
      return { exitCode: 1, stderr: usage };
    },
  });
}
