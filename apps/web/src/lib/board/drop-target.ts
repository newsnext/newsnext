import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"

export function getDropPosition(event: Pick<ElementEventBasePayload, "location">, element: Element | null) {
  if (!element || !event.location.current.dropTargets.some(target => target.element === element))
    return
  const bounds = element.getBoundingClientRect()
  const { clientX, clientY } = event.location.current.input
  if (clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom)
    return { x: clientX - bounds.left, y: clientY - bounds.top }
}
