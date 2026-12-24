import type { BoardItemTarget } from "@/lib/board/board-item"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"

export interface BoardPlacement extends BoardItemTarget {
  preview: HTMLElement | null
}

// Match the saved instance, even when the same Feed or Widget is already on the Board.
export async function animateBoardPlacement({ preview, boardId, kind, id }: BoardPlacement, reveal: () => void) {
  if (!preview?.isConnected || prefersReducedMotion() || !document.startViewTransition) return reveal()
  const slot = document.querySelector<HTMLElement>(`[data-board-id="${CSS.escape(boardId)}"] [data-active-layer] [data-board-kind="${kind}"][data-board-item-id="${CSS.escape(id)}"]`)
  if (!slot) return reveal()

  // The saved slot can already be visible behind the dialog during capture.
  preview.dataset.boardPlacement = "from"
  slot.dataset.boardPlacement = "pending"
  try {
    await document.startViewTransition({
      types: ["board-placement"],
      update() {
        delete preview.dataset.boardPlacement
        slot.dataset.boardPlacement = "to"
        reveal()
      },
    }).finished
  } finally {
    if (slot.dataset.boardPlacement === "pending") reveal()
    delete preview.dataset.boardPlacement
    delete slot.dataset.boardPlacement
  }
}
