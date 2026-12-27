import type { BoardItemTarget } from "@/lib/board/board-item"
import type { LiveCardViewModel } from "@/types/feed"
import type { LiveCardProps } from "./index"
import { isEqual } from "es-toolkit"
import { createMemo } from "solid-js"
import { useSortable } from "@/hooks/use-sortable"
import { LiveCard } from "./index"

interface DraggableLiveCardProps extends Pick<LiveCardProps, "class" | "active" | "eager" | "frontOnly" | "visibilityRef"> {
  feed: LiveCardViewModel & { boardId: string }
  sortable: boolean
}
export function DraggableLiveCard(props: DraggableLiveCardProps) {
  const target = createMemo<BoardItemTarget<"card">>(() => ({ kind: "card", id: props.feed.id, boardId: props.feed.boardId }), { equals: isEqual })
  const sortable = useSortable(() => props.sortable ? target() : undefined)
  return (
    <LiveCard
      feed={props.feed}
      target={target()}
      active={props.active}
      eager={props.eager}
      frontOnly={props.frontOnly}
      visibilityRef={props.visibilityRef}
      nodeRef={sortable.setNodeRef}
      dragHandleRef={sortable.dragHandleRef}
      class={props.class}
    />
  )
}
