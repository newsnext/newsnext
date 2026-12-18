import type { ElementEventBasePayload, ElementEventPayloadMap } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { disableNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/utils/disable-native-drag-preview"
import { COLORS } from "@newsnext/shared/theme"
import { animateElement, prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { thumbnailSize } from "../card-thumbnail"

export function canDragCardHeader({ input }: { input: { clientX: number, clientY: number } }): boolean {
  const target = document.elementFromPoint(input.clientX, input.clientY)
  return !target?.closest("[data-card-drag-excluded], button, a, input, select, textarea")
}

function movePreview(preview: HTMLElement, pointer: { clientX: number, clientY: number }) {
  preview.style.transform = `translate3d(${pointer.clientX}px, ${pointer.clientY}px, 0) translate(-50%, -12px)`
}

// The island owns the destination lifetime. Claim the current preview before
// drag cleanup and keep it visible until the island can collapse.
export function animateCardPlacement(event: Pick<ElementEventBasePayload, "location">, boardId: string): Animation | undefined {
  const folder = event.location.current.dropTargets.find(item => item.element.getAttribute("data-board-folder") === boardId)?.element
  const slot = folder?.querySelector<HTMLElement>("[data-folder-slot]")
  const preview = document.querySelector<HTMLElement>("body > [data-card-drag-preview]:not([data-placing])")
  if (!slot || !preview?.animate || prefersReducedMotion()) return
  // A quick drop can precede the next animation-frame drag event.
  movePreview(preview, event.location.current.input)
  const from = preview.getBoundingClientRect()
  const to = slot.getBoundingClientRect()
  if (!from.width || !from.height || !to.width || !to.height) return

  // On fast releases the folder is still scaling around its center. Project
  // the slot into its final position without interrupting that transition.
  const frame = slot.closest<HTMLElement>("[data-folder-preview]")
  const bounds = frame?.getBoundingClientRect()
  const zoom = frame && bounds?.width && frame.offsetWidth ? frame.offsetWidth / bounds.width : 1
  const slotX = to.left + to.width / 2
  const slotY = to.top + to.height / 2
  const dx = bounds ? slotX - (bounds.left + bounds.width / 2) : 0
  const dy = bounds ? slotY - (bounds.top + bounds.height / 2) : 0
  const scale = Math.min(to.width / from.width, to.height / from.height) * zoom
  const x = slotX + dx * (zoom - 1) - from.width / 2
  const y = slotY + dy * (zoom - 1) - from.height / 2
  const at = (left: number, top: number, size: number) => `translate3d(${left}px, ${top}px, 0) scale(${size})`
  preview.setAttribute("data-placing", "")
  slot.setAttribute("data-landing", "")
  // The island covers the drag image. Reveal it above the island only as
  // it shrinks, keeping the transform continuous across the opacity ramp.
  const animation = animateElement(preview, [
    { transform: at(from.left, from.top, 1), opacity: 0, easing: "cubic-bezier(.22,.55,.22,1)" },
    { opacity: 1, offset: 0.24 },
    { transform: at(x, y, scale), opacity: 1, offset: 0.72 },
    { transform: at(x, y, scale), opacity: 0 },
  ], { duration: 300, fill: "both" })
  const cleanup = () => {
    preview.remove()
    slot.removeAttribute("data-landing")
  }
  void animation.finished.then(cleanup, cleanup)
  return animation
}

export function generateCardDragPreview({ source, location, nativeSetDragImage }: ElementEventPayloadMap["onGenerateDragPreview"]) {
  const header = source.dragHandle
  const shell = header?.closest<HTMLElement>("[data-card-shell]")
  if (!nativeSetDragImage || !header || !shell || !source.element.contains(shell)) return
  disableNativeDragPreview({ nativeSetDragImage })

  const previous = document.querySelector<HTMLElement>("body > [data-card-drag-preview][data-placing]")
  previous?.getAnimations().forEach(animation => animation.cancel())
  previous?.remove()

  // Match Board thumbnails without mounting another copy of the card body.
  const preview = document.createElement("div")
  const scope = shell.closest(COLORS.map(color => `.${color}`).join(","))
  const theme = COLORS.find(color => scope?.classList.contains(color))
  if (theme) preview.classList.add(theme)
  preview.setAttribute("data-card-drag-preview", "")
  preview.inert = true
  const rect = shell.getBoundingClientRect()
  Object.assign(preview.style, thumbnailSize(rect, 3))
  if (source.element.hasAttribute("data-short")) preview.setAttribute("data-short", "")
  const icon = header.querySelector("[data-card-icon]")?.firstElementChild
  if (icon) preview.append(icon.cloneNode(true))

  movePreview(preview, location.initial.input)
  document.body.append(preview)
  const stop = monitorForElements({
    onDrag: event => movePreview(preview, event.location.current.input),
    onDrop() {
      stop()
      if (!preview.hasAttribute("data-placing")) preview.remove()
    },
  })
}
