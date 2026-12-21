import type { BoardLayer } from "@/lib/board"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"

export interface BoardPlacement {
  boardId: string
  layer: BoardLayer
  id: string
  preview: HTMLElement | null
}

// Match the saved instance, even when the same Feed or Widget is already on the Board.
export async function animateBoardPlacement({ preview, layer, id }: BoardPlacement, reveal: () => void) {
  if (!preview?.isConnected || prefersReducedMotion() || !document.startViewTransition) return reveal()
  const attribute = layer === "now" ? "data-live-card-id" : "data-live-widget-id"
  const slot = document.querySelector<HTMLElement>(`[data-active-layer] [${attribute}="${CSS.escape(id)}"]`)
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
