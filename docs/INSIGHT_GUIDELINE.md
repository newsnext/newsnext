# Insight Guideline

Insights define data processing; LiveWidgets place their views on Boards.
The daemon runs trusted `data.mjs` scripts, while the Web host renders custom
`index.html` views in sandboxed frames. This guide owns the host/view contract;
field semantics live in SDK types and visual rules in the Design Guideline.

- Manifest/view/data types:
  `apps/web/src/components/next-layer/catalog/insight-manifest.ts`,
  `packages/sdk/src/models/insight-view.ts`,
  `packages/sdk/src/models/board.ts` (`LiveWidget*`, `WidgetPatch`),
  `packages/sdk/src/client/types.ts` (`LiveWidgetDataQuery/Result`).
- Host/content protocol:
  `apps/web/src/lib/insight/widget-host.ts`,
  `apps/web/src/components/next-layer/live-widget-grid.tsx`.

## Definition vs instance

`insightId` names the definition (its directory); `liveWidgetId` names one
installed placement. All edits, moves, and removal target `liveWidgetId`.
`client.liveWidgets.data` addresses the definition. Identical definition
inputs share the daemon result cache. Repeated `liveWidget.create` calls may
reuse one definition in one Board; each returns an independent `liveWidgetId`.

## One LiveWidget, one function

Each LiveWidget serves one primary task with one main view or control. Data and
interaction that directly support that task belong together; independently
useful charts, metrics, feeds, and controls belong in separate Insights. At the
minimum `2×1` size, the primary function must remain clear and usable. Larger
sizes may show more detail of the same function, not add another function.

## Host owns the shell

The host owns title, refresh state/button, drag behavior, nested content
surface, error/connection treatment, and the details back (same flip,
header, and editors as LiveCards). Content must not repeat title, refresh
control, padding, shell, or background; iframe background stays transparent.
The shell derives loading/empty/malformed/error status and renders it once
in a single bottom layer; renderers stay free of loading and status text.

## Content protocol

- `apps/web/public/insights/newsnext.js` and `newsnext.css` own the shared
  custom-view runtime and styles. The Web build packages them at their stable
  `/insights/newsnext.*` URLs. The daemon's main HTTP listener serves both these
  assets and custom `/insights/<id>/...` files directly. Local and plugin view
  documents remain in their definition directories.
- Custom views answer `newsnext.widget.ready` once their listener is
  installed. The host sends `newsnext.widget.data`
  (`status`, `stale`, `queries`, `params`, `layout`, `insightId`,
  `liveWidgetId`) and re-sends the latest payload after each load/refresh.
- Views report empty/malformed data via `newsnext.widget.status`
  (`message: null` clears); the host renders it in the shared status layer.
- Views keep natural content height and report it via
  `newsnext.widget.size`. Documents must not scroll (`overflow: hidden`
  root, no viewport heights or inner scroll); the content panel owns scroll.
- Custom views may bundle `@newsnext/sdk/widget` for query Actions and history.
  Manifest snapshot scope does not restrict SDK calls. The Web host forwards
  these requests to `/api/insight`.

## Data pipeline

The daemon materializes manifest `data.queries`, then passes them to an optional
`data.mjs` loader. Its returned object replaces the named query results. Scripts
run in a cancellable moejs VM with a 55-second budget and 16 MiB JSON result limit;
entry paths stay inside the Insight directory.

Active visible Widgets request data on mount/re-entry, focus, manual refresh and
every five minutes; hidden documents pause polling. Identical
definition/scope/parameter inputs share in-flight work and 60-second result reuse;
definition or dependency changes invalidate reuse. Inactive views release pending
HTTP and image work while retaining displayed data; shared execution continues
for other active callers and stops when its last caller leaves. A data-free Insight skips
snapshot/evaluation requests and receives an empty ready payload. Custom documents
mount on first active visibility and retain their frame across later exits.
Placement overrides use `liveWidget.configure`; `{}` restores
the section's definition defaults. See the
[data workflow](../skills/newsnext-sdk/references/insight-authoring.md#data) for authoring.

Show saved data before refreshing, and keep the mounted view readable during
input changes and failed refreshes. Use the newer snapshot for the current inputs;
never carry retained data across Insight definitions. Catalog refresh errors and
daemon disconnections report their status without unmounting saved views. A
successful catalog update still replaces removed definitions with their missing
definition placeholder.

## Related guides

- Next Layer grid, shell, header, back, palette, motion, and preset
  presentation rules: [Design Guideline](DESIGN_GUIDELINE.md). Insight sizes
  are half-LiveCard grid units; layout clamping lives in `grid/widget-layout.ts`.
- Feed-style `params` schema, loaders, templates, and query semantics:
  [Feed Authoring Guide](SOURCE_GUIDELINE.md) and
  `@newsnext/sdk/source` / `packages/sdk` TSDoc.
- Runtime and session ownership:
  [AGENTS.md](../AGENTS.md#runtime-and-data-boundaries).

## Scaffold and verify

Scaffold with `bun run cli insight create <insight-id>`, validate with
`bun run cli insight validate <insight-id>`, then test data and install via
`liveWidget.create` on an explicitly chosen Board. See the
[validation and installation workflow](../skills/newsnext-sdk/references/insight-authoring.md#validate-and-install).
