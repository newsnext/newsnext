# Insight Guideline

Insights define data processing; LiveWidgets carry their configured views.
Together they span two sides: the trusted Web host shell and untrusted
content (`data.mjs` producers, custom `index.html` views). This file keeps
only that cross-cutting contract. Field semantics live as TSDoc on the
types; visual rules live in the Design Guideline.

- Manifest/view/data types:
  `apps/web/src/components/next-layer/catalog/insight-manifest.ts`,
  `packages/sdk/src/models/insight-view.ts`,
  `packages/sdk/src/models/board.ts` (`LiveWidget*`, `WidgetPatch`),
  `packages/sdk/src/client/types.ts` (`LiveWidgetDataQuery/Result`).
- Host/content protocol:
  `apps/web/src/lib/insight/widget-host.ts`,
  `apps/web/src/components/next-layer/live-widget-grid.tsx` (`postData`).

## Definition vs instance

Feeds acquire data and are carried by LiveCards. Insights query, transform,
and analyze data and are carried by LiveWidgets.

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
  assets and custom `/insights/<id>/...` files directly;
  there is no separate Insight HTTP server. Local and plugin view documents
  remain in their definition directories, and `data.mjs` runs in the daemon.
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

`data.mjs` default-exports an async loader returning named query results;
or declare `data.queries` in the manifest; or omit both for data-free
(no refresh button). JS receives materialized snapshots and its return
replaces them. Runs are bounded (60s, 16 MiB JSON); entry paths stay inside
the Insight directory; stdout carries JSON, diagnostics go to stderr.
Initial visibility, becoming visible again, window focus and manual refresh
execute the pipeline. There is no timer or background schedule; all requests
share the daemon's 60-second request protection window. Placement metadata/params
overrides apply via `liveWidget.configure`; `{}` restores definition defaults.

## Linked rules (not copied here)

- Next Layer grid, shell, header, back, palette, motion, and preset
  presentation rules: [Design Guideline](DESIGN_GUIDELINE.md). Insight sizes
  are half-LiveCard grid units; layout clamping lives in `grid/widget-layout.ts`.
- Feed-style `params` schema, loaders, templates, and query semantics:
  [Feed Authoring Guide](SOURCE_GUIDELINE.md) and
  `@newsnext/sdk/source` / `packages/sdk` TSDoc.
- Host lifecycle and layering:
  [Application Architecture](APPLICATION_ARCHITECTURE.md).

## Scaffold and verify

Scaffold with `bun run cli insight create <insight-id>`, validate with
`bun run cli insight validate <insight-id>`, then test data and install via
`liveWidget.create` on an explicitly chosen Board. See the
[validation and installation workflow](../skills/newsnext-sdk/references/insight-authoring.md#validate-and-install).
