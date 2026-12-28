function rotateBoards<T>(boards: readonly T[], first: number) {
  return first === 0 ? boards : [...boards.slice(first), ...boards.slice(0, first)]
}

// Preserve cyclic order. For an even count, choose the more balanced middle slot.
export function centeredBoardRow<T extends { id: string }>(boards: readonly T[], anchorId: string, widths: ReadonlyMap<string, number>) {
  const count = boards.length
  const anchor = boards.findIndex(board => board.id === anchorId)
  if (anchor < 0 || count < 3)
    return boards

  let before = Math.floor((count - 1) / 2)
  if (count % 2 === 0) {
    const widthAt = (offset: number) => widths.get(boards[(anchor + offset + count) % count]!.id) ?? 0
    let balance = 0
    for (let distance = 1; distance <= before; distance++)
      balance += widthAt(distance) - widthAt(-distance)
    if (balance > 0)
      before++
  }
  return rotateBoards(boards, (anchor - before + count) % count)
}

interface BoardDragOptions {
  edges: () => number[]
  current: () => number
  columnAnchor?: () => DOMRect
  preview: (layout: BoardDragLayout | null) => void
  select: (index: number) => void
}

export interface BoardDragLayout {
  vertical?: { first: number, rowHeight: number, width: number, left: number }
  before: number
  after: number
  offset: number
  index: number
  mask?: string
}

function measureStrip(anchor: DOMRect, edges: number[], current: number, axis: "horizontal" | "up" | "down", columnAnchor = anchor) {
  const count = edges.length - 1
  if (count < 2 || !anchor.width || !anchor.height || current < 0 || current >= count)
    return
  if (axis !== "horizontal") {
    // At the top of the window, wrap the list instead of hiding earlier Boards.
    const rowHeight = anchor.height
    const width = edges.reduce((widest, edge, i) => Math.max(widest, edge - (edges[i - 1] ?? 0)), columnAnchor.width)
    const before = axis === "up" ? Math.min(rowHeight, Math.max(0, anchor.top - 8)) : 0
    const first = axis === "up" ? (current + count - 1) % count : current
    const low = anchor.top - before
    const high = Math.max(anchor.bottom, Math.min(window.innerHeight - 8, low + count * rowHeight))
    const center = columnAnchor.left + columnAnchor.width / 2
    return {
      vertical: { first, rowHeight, width, left: center - width / 2 - anchor.left },
      before,
      after: high - anchor.bottom,
      low,
      high,
      crossStart: center - width / 2 - 8,
      crossEnd: center + width / 2 + 8,
      min: 0,
      max: count * rowHeight - (high - low),
      indexAt: (position: number) => (first + Math.floor(position / rowHeight)) % count,
    }
  }

  const start = edges[current]!
  const remaining = edges[count]! - edges[current + 1]!
  const before = Math.min(start, Math.max(0, anchor.left - 12))
  const after = Math.min(remaining, Math.max(0, window.innerWidth - anchor.right - 12))
  return {
    before,
    after,
    low: anchor.left - before,
    high: anchor.right + after,
    crossStart: anchor.top - 8,
    crossEnd: anchor.bottom + 8,
    min: before - start,
    max: remaining - after,
    indexAt: (position: number) => edges.findIndex(edge => edge > position) - 1,
  }
}

export function createBoardNavDrag(options: BoardDragOptions) {
  let start: PointerEvent | undefined
  let anchor: DOMRect
  let strip: ReturnType<typeof measureStrip>
  let layout: BoardDragLayout | undefined
  let dragging = false
  let frame = 0

  function track(event: PointerEvent, scroll = false) {
    if (!strip)
      return
    const { before, after, low, high, min, max, vertical } = strip
    const along = vertical ? event.clientY : event.clientX
    const across = vertical ? event.clientX : event.clientY
    const inside = across >= strip.crossStart && across < strip.crossEnd
    const direction = !inside ? 0 : along < low + 16 ? -1 : along > high - 16 ? 1 : 0
    let offset = layout?.offset ?? 0
    if (scroll)
      offset = Math.max(min, Math.min(max, offset + direction * 4))

    // Clamp along the drag axis and hold the last highlight on sideways exit.
    let index = layout?.index ?? options.current()
    if (inside || along < low || along >= high) {
      const position = Math.max(low, Math.min(along, high - 1)) - low + offset - min
      const target = strip.indexAt(position)
      if (target >= 0)
        index = target
    }
    if (event.type === "pointerup")
      return index
    if ((direction < 0 && offset > min) || (direction > 0 && offset < max))
      frame = requestAnimationFrame(() => track(event, true))
    if (layout?.index !== index || layout.offset !== offset) {
      const mask = offset > min || offset < max
        ? `linear-gradient(to ${vertical ? "bottom" : "right"}, ${offset > min ? "transparent, black 2rem" : "black"}, ${offset < max ? "black calc(100% - 2rem), transparent" : "black"})`
        : undefined
      layout = { before, after, offset, index, mask, vertical }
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
      anchor = event.currentTarget.getBoundingClientRect()
      event.currentTarget.setPointerCapture(event.pointerId)
      window.addEventListener("blur", cancel)
      window.addEventListener("resize", cancel)
      window.addEventListener("keydown", handleKey)
    },
    move(event: PointerEvent) {
      if (!start || start.pointerId !== event.pointerId)
        return
      if (!dragging) {
        const dx = event.clientX - start.clientX
        const dy = event.clientY - start.clientY
        if (Math.hypot(dx, dy) < 4)
          return
        const axis = Math.abs(dx) >= Math.abs(dy) ? "horizontal" : dy < 0 ? "up" : "down"
        strip = measureStrip(anchor, options.edges(), options.current(), axis, axis === "horizontal" ? undefined : options.columnAnchor?.())
        dragging = true
      }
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
