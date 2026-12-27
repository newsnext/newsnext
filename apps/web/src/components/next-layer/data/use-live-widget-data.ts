import type { WidgetTriggers } from "@newsnext/sdk/models"
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { QueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { widgetVisibleInterval } from "@newsnext/sdk/models"
import { createMemo } from "solid-js"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { liveDataQueryOptions, useLiveData } from "@/hooks/use-live-data"
import { actions } from "@/lib/actions"
import { widgets } from "@/lib/widget/sdk-client"

interface WidgetDataInput {
  params: Record<string, unknown>
  widgetId: string
  liveWidgetId?: string
  browserConnectionId?: string
  cardIds: string[]
  previewCardIds?: string[]
  dataRevision: string
  on?: WidgetTriggers
}

const sortedCards = (ids: string[]) => [...new Set(ids)].sort()

// Match the daemon's FNV-1a notification hint. Cache identity always uses the full inputs.
export function widgetInputKey({ cardIds, params, browserConnectionId }: Pick<WidgetDataInput, "cardIds" | "params" | "browserConnectionId">) {
  const entries = Object.keys(params).sort().map((name) => {
    const value = params[name]
    return [name, typeof value === "number" ? String(value) : value]
  })
  const bytes = new TextEncoder().encode(JSON.stringify([sortedCards(cardIds), entries, browserConnectionId ?? ""]))
  let hash = 0xcbf29ce484222325n
  for (const byte of bytes)
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return hash.toString(16).padStart(16, "0")
}

// Snapshot status can change without changing the timestamp of the last successful run.
function newestWidgetData(previous: WidgetDataResult | null | undefined, incoming: WidgetDataResult | null) {
  return previous && (!incoming || previous.refreshedAt > incoming.refreshedAt) ? previous : incoming
}

export function getWidgetDataQueryOptions(input: WidgetDataInput, client: QueryClient) {
  const { widgetId, liveWidgetId, browserConnectionId, params, dataRevision } = input
  const cardIds = sortedCards(input.cardIds)
  const request = { widgetId, cardIds: input.previewCardIds ? sortedCards(input.previewCardIds) : cardIds, params }
  let entering = true
  return liveDataQueryOptions<WidgetDataResult | null>(client, {
    queryKey: ["live-widget", widgetId, browserConnectionId, cardIds, dataRevision, params],
    // Only the display cache survives an executable revision.
    snapshotKey: ["live-widget-snapshot", widgetId, browserConnectionId, cardIds, params],
    interval: widgetVisibleInterval(input.on),
    needsSnapshot: () => entering,
    readSnapshot: (signal) => {
      entering = false
      return liveWidgetId
        ? actions.liveWidget.readSnapshot({ liveWidgetId }, { signal })
        : widgets.readSnapshot(request, { signal })
    },
    load: (signal, _, trigger) => liveWidgetId
      ? actions.liveWidget.load({ liveWidgetId, trigger }, { signal })
      : widgets.data({ ...request, trigger }, { signal }),
    share: newestWidgetData,
  })
}

export function useWidgetData(input: Accessor<WidgetDataInput>, active: Accessor<boolean>) {
  const query = useLiveData(client => getWidgetDataQueryOptions(input(), client), {
    active,
    identity: () => JSON.stringify([input().widgetId, input().browserConnectionId]),
  })
  const key = createMemo(() => widgetInputKey(input()), { lazy: true })
  useDaemonEvent("widget.changed", ({ widgetId, inputKey }) => {
    if (widgetId === input().widgetId && inputKey === key())
      void query.refreshSnapshot()
  })
  return query
}
