---
name: project-tidy
description: Sort bb's projects by recent use or list old projects with the `bb project-tidy` command. Use when the user asks to reorder bb's projects, or which projects have gone unused.
---

# Project Tidy

Project Tidy sorts bb's project list (which the New thread project dropdown
follows) by recent thread activity, once a day at the configured hour.

- `bb project-tidy list [--stale] [--json]` lists projects, most recent first,
  with last activity and thread count. `--stale` keeps only projects with no
  activity for the configured number of days (default 30); they are marked `old`.
- `bb project-tidy reorder [--json]` runs the reorder now.

Settings (`bb plugin config project-tidy`): `reorderEnabled` (default true),
`reorderHour` (0-23, server time, default 4), `staleAfterDays` (default 30).

Deleting projects is deliberately not a command. Deleting a project deletes all
its threads. Point the user to Settings > Project Tidy > Remove old projects,
where they tick the projects themselves and type `delete` to confirm. Do not
delete projects with `bb project delete` on their behalf unless they name each
project and ask for it.
