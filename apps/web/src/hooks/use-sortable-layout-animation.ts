import type { Accessor } from "solid-js"
import { animateElement } from "@newsnext/ui/lib/animate"
import { createEffect, createMemo } from "solid-js"

interface Position {
  x: number
  y: number
  column: number
}
// Animate the outer slots independently of the nested navigation transitions.
export function useSortableLayoutAnimation(listRef: {
  current: HTMLOListElement | null
}, order: Accessor<readonly string[]>, enabled: Accessor<boolean>): void {
  const orderKey = createMemo(() => JSON.stringify(order()))
  const positionsRef = { current: new Map<HTMLElement, Position>() }
  const animationsRef = { current: new Map<HTMLElement, Animation>() }
  const animateLayout = (columnChangesOnly: boolean, animate = enabled()) => {
    const list = listRef.current
    if (!list)
      return
    const animations = animationsRef.current
    const positions = new Map<HTMLElement, Position>()
    const movements: {
      element: HTMLElement
      x: number
      y: number
    }[] = []
    let rowTop: number | undefined
    let column = 0
    // Batch geometry reads before cancelling or starting any animations.
    for (const element of list.querySelectorAll<HTMLElement>("[data-live-card-id]")) {
      const x = element.offsetLeft
      const y = element.offsetTop
      column = y === rowTop ? column + 1 : 0
      rowTop = y
      const position = { x, y, column }
      positions.set(element, position)
      const previous = positionsRef.current.get(element)
      if (!animate || !previous)
        continue
      if (columnChangesOnly && previous.column === column)
        continue
      const transform = animations.has(element)
        ? new DOMMatrixReadOnly(getComputedStyle(element).transform)
        : null
      const deltaX = previous.x - x + (transform?.m41 ?? 0)
      const deltaY = previous.y - y + (transform?.m42 ?? 0)
      if (Math.abs(deltaX) > 0.5 || Math.abs(deltaY) > 0.5)
        movements.push({ element, x: deltaX, y: deltaY })
    }
    positionsRef.current = positions
    if (movements.length === 0 && animate)
      return
    for (const animation of animations.values())
      animation.cancel()
    animations.clear()
    for (const { element, x, y } of movements) {
      const animation = animateElement(element, [
        { transform: `translate(${x}px, ${y}px)` },
        { transform: "translate(0, 0)" },
      ], { duration: 180, easing: "ease" })
      animations.set(element, animation)
      animation.onfinish = () => {
        if (animations.get(element) === animation)
          animations.delete(element)
      }
    }
  }
  createEffect(() => [listRef, enabled(), orderKey()] as const, ([_listRef, currentEnabled, _orderKey]) => animateLayout(false, currentEnabled))
  createEffect(() => [listRef] as const, ([currentListRef]) => {
    const list = currentListRef.current
    if (!list)
      return
    const animations = animationsRef.current
    // Resizing moves the grid immediately; animate only cards that change columns.
    const observer = new ResizeObserver(() => animateLayout(true))
    observer.observe(list)
    return () => {
      observer.disconnect()
      for (const animation of animations.values())
        animation.cancel()
      animations.clear()
      positionsRef.current.clear()
    }
  })
}
