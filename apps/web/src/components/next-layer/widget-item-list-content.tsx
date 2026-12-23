import type { Color } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { WidgetView } from "./catalog/widget-manifest"
import { createSignal } from "solid-js"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { LiveCardItems } from "@/components/live-card/card-items"
import { FeedMarkScaleProvider } from "@/components/live-card/feed-mark-scale"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import type { NewsItem } from "@/types/feed"

interface WidgetItemListContentProps {
  ui: Extract<WidgetView, {
    preset: "live-card"
  }>
  title: string
  color: Color
  failed: boolean
  items: NewsItem[]
  onRefresh: () => void
}
export function WidgetItemListContent(props: WidgetItemListContentProps): JSX.Element {
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  const identity = { get title() {
    return [props.title]
  }, get color() {
    return props.color
  } }
  return (
    <div ref={setScrollElement} class="relative size-full overflow-y-auto p-(--inset-panel)" onPointerDown={event => event.stopPropagation()}>
      <LiveCardIdentityContext value={identity}>
        {props.failed && <FeedErrorState onRefresh={props.onRefresh} />}
        <FeedMarkScaleProvider items={props.items} feedKey={props.ui.query ?? props.title}>
          <LiveCardItems items={props.items} presentationType={props.ui.presentation} scrollElement={scrollElement()} />
        </FeedMarkScaleProvider>
      </LiveCardIdentityContext>
    </div>
  )
}
