import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"

export function isDropWithin(event: Pick<ElementEventBasePayload, "location">, element: Element | null): boolean {
  if (!element || !event.location.current.dropTargets.some(target => target.element === element))
    return false
  const pointer = event.location.current.input
  const bounds = element.getBoundingClientRect()
  return pointer.clientX >= bounds.left && pointer.clientX <= bounds.right
    && pointer.clientY >= bounds.top && pointer.clientY <= bounds.bottom
}
