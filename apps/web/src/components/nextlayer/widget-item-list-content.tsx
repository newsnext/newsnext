import type { Color } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { InsightView } from "./catalog/insight-manifest"
import { createMemo, createSignal } from "solid-js"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { LiveCardItems } from "@/components/live-card/card-items"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { useFeedMarkScales } from "@/hooks/use-feed-mark-scales"
import { parseWidgetItems } from "./data/widget-items"

interface WidgetItemListContentProps {
  ui: Extract<InsightView, {
    preset: "live-card"
  }>
  title: string
  color: Color
  loading: boolean
  queries: Record<string, unknown>
  onRefresh: () => void
}
export function WidgetItemListContent(props: WidgetItemListContentProps): JSX.Element {
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  const result = createMemo(() => {
    const data = props.queries[props.ui.query]
    try {
      return {
        items: parseWidgetItems(data),
        error: undefined,
      }
    } catch (error) {
      return {
        items: [],
        error: error instanceof Error ? error.message : "Invalid Widget data",
      }
    }
  })
  const identity = { get title() {
    return [props.title]
  }, get color() {
    return props.color
  } }
  const groups = createMemo(() => [{ items: result().items, feedKey: props.ui.query }])
  const markScales = useFeedMarkScales(() => groups())
  const markScale = createMemo(() => markScales().get(props.ui.query))
  return (
    <div ref={setScrollElement} class="relative size-full overflow-y-auto px-2 py-2" onPointerDown={event => event.stopPropagation()}>
      <LiveCardIdentityContext value={identity}>
        {!props.loading && result().error && result().items.length === 0 && <FeedErrorState onRefresh={props.onRefresh} />}
        <LiveCardItems items={result().items} presentationType={props.ui.presentation} scrollElement={scrollElement()} markScale={markScale()} />
      </LiveCardIdentityContext>
    </div>
  )
}
