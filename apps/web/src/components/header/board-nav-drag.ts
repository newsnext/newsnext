interface BoardDragOptions {
  edges: () => number[]
  current: () => number
  preview: (layout: BoardDragLayout | null) => void
  select: (index: number) => void
}

export interface BoardDragLayout {
  before: number
  after: number
  offset: number
  index: number
  mask?: string
}

function measureStrip(anchor: DOMRect, edges: number[], current: number) {
  const start = edges[current]
  const end = edges[current + 1]
  const total = edges.at(-1) ?? 0
  if (edges.length < 3 || !anchor.width || start === undefined || end === undefined)
    return

  // Expand independently on each side to keep the pressed label stationary.
  const before = Math.min(start, Math.max(0, anchor.left - 12))
  const after = Math.min(total - end, Math.max(0, window.innerWidth - anchor.right - 12))
  return {
    before, after, edges,
    left: anchor.left - before,
    right: anchor.right + after,
    top: anchor.top - 8,
    bottom: anchor.bottom + 8,
    min: before - start,
    max: total - end - after,
  }
}

export function createBoardNavDrag(options: BoardDragOptions) {
  let start: PointerEvent | undefined
  let strip: ReturnType<typeof measureStrip>
  let layout: BoardDragLayout | undefined
  let dragging = false
  let frame = 0

  function track(event: PointerEvent, scroll = false) {
    if (!strip)
      return
    const { before, after, left, right, top, bottom, min, max, edges } = strip
    const { clientX: x, clientY: y } = event
    const withinRow = y >= top && y < bottom
    const direction = !withinRow ? 0 : x < left + 16 ? -1 : x > right - 16 ? 1 : 0
    let offset = layout?.offset ?? 0
    if (scroll)
      offset = Math.max(min, Math.min(max, offset + direction * 4))

    // Hold on vertical exit and clamp horizontal overshoot to the visible end.
    let index = layout?.index ?? options.current()
    if (withinRow || x < left || x >= right) {
      const position = Math.max(left, Math.min(x, right - 1)) - left + offset - min
      const end = edges.findIndex(edge => edge > position)
      if (end > 0)
        index = end - 1
    }
    if (event.type === "pointerup")
      return index
    if ((direction < 0 && offset > min) || (direction > 0 && offset < max))
      frame = requestAnimationFrame(() => track(event, true))
    if (layout?.index !== index || layout.offset !== offset) {
      const mask = offset > min || offset < max
        ? `linear-gradient(to right, ${offset > min ? "transparent, black 2rem" : "black"}, ${offset < max ? "black calc(100% - 2rem), transparent" : "black"})`
        : undefined
      layout = { before, after, offset, index, mask }
      options.preview(layout)
    }
  }

  function cancel(event?: Event) {
    if (!start || (event instanceof PointerEvent && event.pointerId !== start.pointerId))
      return
    cancelAnimationFrame(frame)
    start = undefined
    strip = undefined
    if (layout)
      options.preview(null)
    layout = undefined
    window.removeEventListener("blur", cancel)
    window.removeEventListener("resize", cancel)
    window.removeEventListener("keydown", handleKey)
  }
  function handleKey(event: KeyboardEvent) {
    if (event.key === "Escape")
      cancel()
  }

  return {
    cancel,
    shouldEdit: (event: MouseEvent) => !dragging || event.detail === 0,
    down(event: PointerEvent & { currentTarget: HTMLElement }) {
      if (start || event.button !== 0 || !event.isPrimary)
        return
      dragging = false
      start = event
      strip = measureStrip(event.currentTarget.getBoundingClientRect(), options.edges(), options.current())
      event.currentTarget.setPointerCapture(event.pointerId)
      window.addEventListener("blur", cancel)
      window.addEventListener("resize", cancel)
      window.addEventListener("keydown", handleKey)
    },
    move(event: PointerEvent) {
      if (!start || start.pointerId !== event.pointerId)
        return
      if (!dragging && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4)
        return
      dragging = true
      cancelAnimationFrame(frame)
      track(event)
    },
    up(event: PointerEvent) {
      if (event.pointerId !== start?.pointerId)
        return
      const index = dragging ? track(event) : undefined
      cancel()
      if (index !== undefined && index !== options.current())
        options.select(index)
    },
  }
}
