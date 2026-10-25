import type { Color } from "@newsnext/sdk/models"
import type { InsightView } from "./catalog/insight-manifest"
import { useMemo, useState } from "react"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { LiveCardItems } from "@/components/live-card/card-items"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { useFeedMarkScales } from "@/hooks/use-feed-mark-scales"
import { parseWidgetItems } from "./data/widget-items"

interface WidgetItemListContentProps {
  ui: Extract<InsightView, { preset: "live-card" }>
  title: string
  color: Color
  loading: boolean
  queries: Record<string, unknown>
  onRefresh: () => void
}

export function WidgetItemListContent({ ui, title, color, loading, queries, onRefresh }: WidgetItemListContentProps): React.JSX.Element {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const result = useMemo(() => {
    try {
      return { items: parseWidgetItems(queries[ui.query]), error: undefined }
    } catch (error) {
      return { items: [], error: error instanceof Error ? error.message : "Invalid Widget data" }
    }
  }, [queries, ui.query])
  const identity = useMemo(() => ({ title: [title], color }), [title, color])
  const groups = useMemo(() => [{ items: result.items, feedKey: ui.query }], [result.items, ui.query])
  const markScale = useFeedMarkScales(groups).get(ui.query)

  return (
    <div ref={setScrollElement} className="relative size-full overflow-y-auto px-2 py-2" onPointerDown={event => event.stopPropagation()}>
      <LiveCardIdentityContext value={identity}>
        {!loading && result.error && result.items.length === 0 && <FeedErrorState onRefresh={onRefresh} />}
        <LiveCardItems items={result.items} presentationType={ui.presentation} scrollElement={scrollElement} markScale={markScale} />
      </LiveCardIdentityContext>
    </div>
  )
}
