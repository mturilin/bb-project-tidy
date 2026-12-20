// What: Project Tidy's Settings section — the daily reorder status with a
// "Reorder now" button, and "Remove old projects", a checklist of projects with
// a typed confirmation before anything is deleted.
//
// Why: deleting stale projects one by one through bb's project settings is
// slow, and deleting is irreversible, so the choice must be explicit.
//
// Design notes: nothing is preselected. Old projects (per the plugin setting)
// show by default; "Show all" lists every project. The confirm dialog names
// every project and the threads that go with it, and requires typing "delete".
// The server re-checks ids, so the list here is only a request.
//
// Gotchas: React and the SDK come from the host at load time; this file is
// only loaded by bb, never imported directly.
import { useCallback, useEffect, useMemo, useState } from "react";
import { definePluginApp, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { ProjectRow, ProjectsOverview, ReorderRun, rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SettingsList, SettingsListItem, SettingsListMessage } from "@/components/ui/settings-section";

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

function ago(at: number, now: number): string {
  if (at <= 0) return "never";
  const days = Math.floor((now - at) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  return `${Math.round(days / 30)} months ago`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function useOverview() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<ProjectsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(() => {
    rpc.call("list_projects", null).then(
      (result) => {
        setData(result);
        setError(null);
      },
      (cause) => setError(errorText(cause)),
    );
  }, [rpc]);
  useEffect(refetch, [refetch]);
  useRealtime("projects-changed", refetch);
  return { rpc, data, error, refetch };
}

function ReorderStatus({ last, enabled, hour }: { last: ReorderRun | null; enabled: boolean; hour: number }) {
  const rpc = useRpc<typeof rpcContract>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schedule = enabled ? `Daily at ${String(hour).padStart(2, "0")}:00` : "Daily reorder is off";
  const lastRun = last
    ? `Last run ${new Date(last.at).toLocaleString()}: ${last.error ? `failed (${last.error})` : plural(last.moved, "move")}`
    : "Not run yet";
  return (
    <SettingsList title="Project order" description="Sorts bb's projects, and the New thread project dropdown, by recent thread activity.">
      <SettingsListItem
        title={schedule}
        meta={[lastRun]}
        error={error}
        control={
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => {
              setPending(true);
              setError(null);
              rpc
                .call("reorder_now", null)
                .catch((cause) => setError(errorText(cause)))
                .finally(() => setPending(false));
            }}
          >
            {pending ? "Reordering…" : "Reorder now"}
          </Button>
        }
      />
    </SettingsList>
  );
}

function ConfirmDelete({
  projects,
  open,
  onOpenChange,
  onDeleted,
}: {
  projects: readonly ProjectRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (message: string) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threads = projects.reduce((sum, project) => sum + project.threadCount, 0);
  useEffect(() => {
    if (!open) {
      setTyped("");
      setError(null);
    }
  }, [open]);
  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await rpc.call("delete_projects", {
        projectIds: projects.map((project) => project.id),
        confirmation: "delete",
      });
      const failed = result.failed.map((entry) => `${entry.name}: ${entry.error}`);
      onDeleted(
        [`Deleted ${plural(result.deleted.length, "project")}.`, failed.length ? `Failed: ${failed.join("; ")}` : ""]
          .filter(Boolean)
          .join(" "),
      );
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Delete {plural(projects.length, "project")} and {plural(threads, "thread")}?
          </DialogTitle>
          <DialogDescription>
            This deletes every thread in these projects and removes the worktrees bb made for them, including any
            uncommitted work in those worktrees. It cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {projects.map((project) => (
            <li key={project.id} className="flex justify-between gap-3">
              <span className="truncate">{project.name}</span>
              <span className="shrink-0 text-muted-foreground">{plural(project.threadCount, "thread")}</span>
            </li>
          ))}
        </ul>
        <label className="space-y-1.5 text-sm">
          <span>
            Type <code>delete</code> to confirm
          </span>
          <Input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="Type delete to confirm" />
        </label>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={pending || typed.trim() !== "delete"} onClick={confirm}>
            {pending ? "Deleting…" : `Delete ${plural(projects.length, "project")}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveOldProjects({ projects, staleAfterDays }: { projects: readonly ProjectRow[]; staleAfterDays: number }) {
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const now = Date.now();
  const shown = showAll ? projects : projects.filter((project) => project.stale);
  // Only projects still listed can be deleted, whatever was ticked before.
  const chosen = useMemo(() => projects.filter((project) => selected.has(project.id)), [projects, selected]);
  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <SettingsList
      title="Remove old projects"
      description={`Projects with no thread activity in ${plural(staleAfterDays, "day")}. Tick the ones to delete; nothing is selected for you.`}
    >
      {notice ? <SettingsListMessage>{notice}</SettingsListMessage> : null}
      {shown.length === 0 ? (
        <SettingsListMessage>{showAll ? "No projects." : "No old projects."}</SettingsListMessage>
      ) : (
        shown.map((project) => (
          <SettingsListItem
            key={project.id}
            title={project.name}
            meta={[`Last activity ${ago(project.lastActivityAt, now)}`, plural(project.threadCount, "thread")]}
            leading={
              <Checkbox
                checked={selected.has(project.id)}
                onCheckedChange={(checked) => toggle(project.id, checked === true)}
                aria-label={`Select ${project.name}`}
              />
            }
          />
        ))
      )}
      <div className="flex items-center justify-between gap-2 pt-2">
        <Button variant="ghost" size="sm" onClick={() => setShowAll((current) => !current)}>
          {showAll ? "Show old projects only" : `Show all ${plural(projects.length, "project")}`}
        </Button>
        <Button variant="destructive" size="sm" disabled={chosen.length === 0} onClick={() => setConfirming(true)}>
          Delete selected{chosen.length > 0 ? ` (${chosen.length})` : ""}
        </Button>
      </div>
      <ConfirmDelete
        projects={chosen}
        open={confirming}
        onOpenChange={setConfirming}
        onDeleted={(text) => {
          setNotice(text);
          setSelected(new Set());
        }}
      />
    </SettingsList>
  );
}

function ProjectTidySection() {
  const { data, error } = useOverview();
  if (error) return <SettingsListMessage tone="error">Could not load projects: {error}</SettingsListMessage>;
  if (!data) return <SettingsListMessage>Loading projects…</SettingsListMessage>;
  return (
    <div className="space-y-6">
      <ReorderStatus last={data.lastReorder} enabled={data.reorderEnabled} hour={data.reorderHour} />
      <RemoveOldProjects projects={data.projects} staleAfterDays={data.staleAfterDays} />
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "project-tidy",
    component: ProjectTidySection,
  });
});
