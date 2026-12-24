import type { JSX } from "@solidjs/web"
import type { BoardItemKind } from "@/lib/board/board-item"

export interface BoardSlotRef {
  current: HTMLElement | null
}

interface BoardItemProps {
  kind: BoardItemKind
  id: string
  dragging: boolean
  class: string
  style?: JSX.CSSProperties
  position?: number
  count?: number
  controls?: JSX.Element
  children: (slot: BoardSlotRef) => JSX.Element
}

// Observe and reorder the resting slot. Only the inner card travels during navigation.
export function BoardItem(props: BoardItemProps) {
  const slot: BoardSlotRef = { current: null }
  return (
    <li
      ref={(element) => {
        slot.current = element
      }}
      role="listitem"
      data-board-item-id={props.id}
      data-board-kind={props.kind}
      aria-posinset={props.position}
      aria-setsize={props.count}
      class={props.class}
      style={props.style}
    >
      <div data-board-transition class="board-card relative h-full">
        <div class={props.dragging ? "h-full card-drag-placeholder" : "h-full"}>
          {props.children(slot)}
        </div>
        {props.controls}
      </div>
    </li>
  )
}
