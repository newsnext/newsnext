import { getWidgetSlotFrame } from "./next-layer/grid/widget-layout"

// A 400 × 500 card is 32 × 40 in a Board. The drag image is three times larger.
export const thumbnailScale = 0.08
export const thumbnailRows = 4
const maxHeight = getWidgetSlotFrame({ h: thumbnailRows }).height

export function thumbnailSize(frame: { width: number, height: number }, zoom = 1) {
  const scale = thumbnailScale * zoom
  return {
    width: `${frame.width * scale}px`,
    height: `${Math.min(frame.height, maxHeight) * scale}px`,
  }
}
