import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { getDropPosition } from "./drop-target"

const cardDropTargetKey = Symbol("card-drop-target")
export type CardDropDestination = { kind: "board", boardId: string } | { kind: "trash" }

export function getCardDropTargetData(destination: CardDropDestination): Record<string | symbol, unknown> {
  return { [cardDropTargetKey]: true, ...destination }
}

export function getCardDropDestination(event: Pick<ElementEventBasePayload, "location">): CardDropDestination | undefined {
  for (const target of event.location.current.dropTargets) {
    if (target.data[cardDropTargetKey] !== true || !getDropPosition(event, target.element))
      continue
    if (target.data.kind === "trash")
      return { kind: "trash" }
    if (target.data.kind === "board" && typeof target.data.boardId === "string")
      return { kind: "board", boardId: target.data.boardId }
  }
}
