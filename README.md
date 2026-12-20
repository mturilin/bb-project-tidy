# bb-project-tidy

A bb plugin that sorts bb's projects by recent use once a day and helps remove
old ones. See [PLUGIN_OVERVIEW.md](PLUGIN_OVERVIEW.md) for what it does.

- `tidy.ts`: pure logic (activity, target order, single reorder moves, stale filter).
- `server.ts`: settings, the `daily-reorder` schedule, RPCs, and the `bb project-tidy` CLI.
- `app.tsx`: the Settings section (Project order, Remove old projects).
- `skills/project-tidy/SKILL.md`: tells agents about the CLI.

## Develop

```
npm install
npm run check      # typecheck, node --test, bb plugin build
bb plugin install .
```

Tests use Node's built-in runner with type stripping (Node 22.18+), and the
SDK's fake plugin host for `server.ts`.
