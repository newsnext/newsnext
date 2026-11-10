import type { FeedMetadata } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { LiveCardProps } from "./index"
import type { LiveCard as LiveCardModel } from "@/lib/feed"
import type { FeedDescriptor } from "@/types/feed"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { canDragCardHeader, generateCardDragPreview } from "@/components/card-shell/drag-preview"
import { useSortable } from "@/hooks/use-sortable"
import { createLiveCard } from "@/lib/feed"
import { LiveCard } from "./index"

interface DraggableLiveCardProps {
  boardId: string | null
  descriptor: FeedDescriptor
  resolvedMetadata?: FeedMetadata
  dragging: boolean
  liveCard: () => LiveCardModel
  sortable?: boolean
}
interface SortableLiveCardProps extends Pick<LiveCardProps, "class" | "eager" | "feed" | "visibilityRef"> {
  dragging?: boolean
  sortable?: boolean
}
export function SortableLiveCard(props: SortableLiveCardProps): JSX.Element {
  const id = createMemo(() => props.feed.id)
  const sortable = useSortable({
    get canDrag() {
      return canDragCardHeader
    },
    get enabled() {
      return props.sortable ?? true
    },
    get id() {
      return id()
    },
    get onGenerateDragPreview() {
      return generateCardDragPreview
    },
  })
  return (<LiveCard feed={props.feed} target={{ kind: "card", cardId: id() }} eager={props.eager} visibilityRef={props.visibilityRef} nodeRef={sortable.setNodeRef} dragHandleRef={props.sortable ?? true ? sortable.setHandleRef : undefined} class={cn(props.class, (props.dragging ?? false) && "card-drag-placeholder")} />)
}
function DraggableLiveCardComponent(props: DraggableLiveCardProps) {
  const visibilityRef = { current: null as HTMLLIElement | null }
  const card = () => props.liveCard()
  const feed = createMemo(() => createLiveCard(props.descriptor, card(), props.boardId, props.resolvedMetadata))
  return (
    <li
      ref={(element) => {
        visibilityRef.current = element
      }}
      data-live-card-id={card().cardId}
      class="relative"
    >
      <div data-live-card-transition>
        <SortableLiveCard feed={feed()} sortable={props.sortable ?? true} dragging={props.dragging} visibilityRef={visibilityRef} />
      </div>
    </li>
  )
}
// Board animation/layout renders stop here; LiveCard data subtrees stay untouched.
export const DraggableLiveCard = DraggableLiveCardComponent
