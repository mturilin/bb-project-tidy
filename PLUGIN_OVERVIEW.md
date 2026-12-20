Keep bb's project list in the order you actually use it, and clear out the
projects you have finished with.

## What you get

- **Daily reorder.** Every day (04:00 server time by default) bb's projects are
  sorted by their most recent thread activity. The New thread project dropdown
  follows that order, so the projects you work in sit at the top.
- **Reorder now**, from the plugin's settings or `bb project-tidy reorder`.
- **Remove old projects.** A checklist of projects with no thread activity for
  30 days (configurable). Nothing is preselected. Deleting asks you to type
  `delete` and names every project and its thread count first.

## How it works

A project's activity is the newest of its creation time and its threads' last
update, archived threads included. Each reorder moves only the projects that
are out of place. Nothing leaves the machine.

## Caution

Deleting a project deletes all its threads and the worktrees bb made for them.
It cannot be undone.
