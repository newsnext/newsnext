import type { WidgetDropTarget } from "./widget-layout"
import { describe, expect, it } from "bun:test"
import { clampWidgetWidth, getClosestWidgetDropTarget, getResizedWidgetFrame, getResizedWidgetSize, getWidgetColumns, getWidgetDropTargets, getWidgetGridHeight, getWidgetGridLayout, getWidgetSlotFrame, WIDGET_COLUMN_WIDTH, WIDGET_GAP, WIDGET_ROW_HEIGHT } from "./widget-layout"

describe("clampWidgetWidth", () => {
  it("clamps widths to two units while retaining half-card increments", () => {
    expect([0, 1, 2, 3, 4, 6, 8, 12].map(clampWidgetWidth)).toEqual([2, 2, 2, 3, 4, 4, 4, 4])
  })
})

describe("getWidgetGridLayout", () => {
  const nodes = [
    { id: "first", x: 6, y: 10, w: 2, h: 4 },
    { id: "second", x: 0, y: 0, w: 3, h: 2 },
    { id: "third", x: 7, y: 0, w: 1, h: 2 },
  ]

  it("pairs adjacent short Widgets in a card-high strip without changing saved sizes", () => {
    const widgets = [{ w: 2, h: 1 }, { w: 2, h: 1 }, { w: 4, h: 2 }, { w: 3, h: 1 }, { w: 2, h: 1 }, { w: 2, h: 4 }]
    const layout = getWidgetGridLayout("horizontal", widgets)
    expect(layout.map(getWidgetSlotFrame)).toEqual([
      { left: 0, top: 0, width: 400, height: 238 },
      { left: 0, top: 262, width: 400, height: 238 },
      { left: 424, top: 0, width: 824, height: 500 },
      { left: 1272, top: 0, width: 612, height: 238 },
      { left: 1272, top: 262, width: 400, height: 238 },
      { left: 1908, top: 0, width: 400, height: 500 },
    ])
    expect(widgets.at(-1)?.h).toBe(4)
  })

  it("uses the same vertical pairing for horizontal drop previews", () => {
    const widgets = [{ id: "a", w: 2, h: 1 }, { id: "b", w: 4, h: 2 }, { id: "c", w: 2, h: 1 }]
    expect(getWidgetGridLayout("horizontal", widgets).map(node => node.x)).toEqual([0, 2, 6])
    const targets = getWidgetDropTargets("horizontal", widgets, 2)
    expect(targets.map(({ x, y }) => [x, y])).toEqual([[6, 0], [0, 1], [0, 0]])
  })

  it("uses supplied order instead of old coordinates and never backfills gaps", () => {
    const before = structuredClone(nodes)
    expect(getWidgetGridLayout(4, nodes).map(({ x, y }) => [x, y])).toEqual([[0, 0], [0, 4], [3, 4]])
    expect(nodes).toEqual(before)
  })

  it("produces the same layout regardless of previous viewport widths", () => {
    const original = getWidgetGridLayout(8, nodes)
    let current = original
    for (const columns of [4, 6, 8, 6, 4, 8]) {
      current = getWidgetGridLayout(columns, current)
      expect(current.map(node => node.id)).toEqual(nodes.map(node => node.id))
      expect(current.map(node => node.w)).toEqual(nodes.map(node => node.w))
    }
    expect(current).toEqual(original)
  })
})

describe("widget drop preview", () => {
  const source = [
    { id: "a", w: 2, h: 4 },
    { id: "wide", w: 4, h: 3 },
    { id: "c", w: 2, h: 6 },
    { id: "d", w: 2, h: 4 },
  ]

  it.each([4, 6, 8, "horizontal"] as const)("matches fully packing every insertion at %s columns", (columns) => {
    for (const [from, item] of source.entries()) {
      const targets = getWidgetDropTargets(columns, source, from)
      expect(targets[0]?.index).toBe(from)
      expect(new Set(targets.map(target => target.index)).size).toBe(source.length)
      for (const { index, x, y } of targets) {
        const order = source.filter(node => node !== item)
        order.splice(index, 0, item)
        expect(getWidgetGridLayout(columns, order)[index]).toMatchObject({ id: item.id, x, y })
      }
    }
  })

  it("selects the actual landing position of a wide card after wrapping", () => {
    const targets = getWidgetDropTargets(8, source, 1)
    expect(getClosestWidgetDropTarget(targets, { x: 4, y: 4 })).toEqual({ x: 4, y: 4, index: 3 })
  })

  it("uses pixel distance rather than treating rows and columns as equal units", () => {
    const targets = [{ x: 0, y: 1, index: 0 }, { x: 1, y: 0, index: 1 }]
    expect(getClosestWidgetDropTarget(targets, { x: 0, y: 0 })).toBe(targets[1])
  })

  it("preserves the existing slot when multiple orders have the same landing position", () => {
    const nodes = [{ id: "a", w: 1, h: 1 }, { id: "b", w: 1, h: 1 }, { id: "wide", w: 4, h: 1 }]
    const targets = getWidgetDropTargets(4, nodes, 2)
    const target = getClosestWidgetDropTarget(targets, { x: 0, y: 1 })!
    expect(target.index).toBe(2)
    expect(targets).toHaveLength(nodes.length)
  })
})

describe("fixed widget widths and resizing", () => {
  it("wraps whole cards and permits overflow instead of shrinking widgets", () => {
    expect([300, 400, 823, 824, 1248, 1672, 2200].map(width => getWidgetColumns(width, [{ w: 2 }]))).toEqual([2, 2, 2, 4, 6, 8, 8])
    expect(getWidgetColumns(300, [{ w: 4 }])).toBe(4)
    expect(getWidgetColumns(600, [{ w: 3 }])).toBe(4)
  })

  it("snaps resizing to cell boundaries and honors size limits", () => {
    const original = { w: 2, h: 4, minW: 2, minH: 2 }
    expect(getResizedWidgetSize(original, { x: 100, y: 20 })).toEqual({ w: 2, h: 4 })
    expect(getResizedWidgetSize(original, { x: 212, y: 262 })).toEqual({ w: 3, h: 5 })
    expect(getResizedWidgetSize(original, { x: -1000, y: -1000 })).toEqual({ w: 2, h: 2 })
    expect(getResizedWidgetSize(original, { x: 10000, y: 100000 })).toEqual({ w: 4, h: 100 })
    expect(original).toEqual({ w: 2, h: 4, minW: 2, minH: 2 })
  })

  it("derives slot frames and the grid height from grid spans", () => {
    expect(getWidgetSlotFrame({ x: 1, y: 2, w: 3, h: 1 })).toEqual({
      left: WIDGET_COLUMN_WIDTH,
      top: WIDGET_ROW_HEIGHT * 2,
      width: WIDGET_COLUMN_WIDTH * 3 - WIDGET_GAP,
      height: WIDGET_ROW_HEIGHT - WIDGET_GAP,
    })
    expect(getWidgetGridHeight([{ y: 0, h: 2 }, { y: 3, h: 1 }])).toBe(WIDGET_ROW_HEIGHT * 4 - WIDGET_GAP)
    expect(getWidgetGridHeight([])).toBe(0)
  })

  it("tracks the pointer within manifest minimums, the card width, and the grid edge", () => {
    const node = { x: 0, y: 0, w: 2, h: 2, minW: 2, minH: 1 }
    const frame = getWidgetSlotFrame(node)
    const gridWidth = WIDGET_COLUMN_WIDTH * 4 - WIDGET_GAP
    expect(getResizedWidgetFrame(node, gridWidth, "both", { x: 40, y: 40 })).toEqual({
      ...frame,
      width: frame.width + 40,
      height: frame.height + 40,
    })
    expect(getResizedWidgetFrame(node, gridWidth, "height", { x: 40, y: 0 })).toEqual(frame)
    expect(getResizedWidgetFrame(node, gridWidth, "both", { x: -1000, y: -1000 })).toEqual({
      ...frame,
      height: WIDGET_ROW_HEIGHT - WIDGET_GAP,
    })
    expect(getResizedWidgetFrame(node, gridWidth, "width", { x: 10000, y: 10000 })).toEqual({ ...frame, width: gridWidth })
    expect(getResizedWidgetFrame(node, gridWidth, "height", { x: 10000, y: 100000 })).toEqual({ ...frame, height: WIDGET_ROW_HEIGHT * 100 - WIDGET_GAP })
    // A Widget already at the grid's right edge cannot preview past it.
    const trailing = { ...node, x: 2 }
    expect(getResizedWidgetFrame(trailing, gridWidth, "width", { x: 10000, y: 0 })).toEqual({
      ...getWidgetSlotFrame(trailing),
      width: WIDGET_COLUMN_WIDTH * 2 - WIDGET_GAP,
    })
  })
})

describe("stable widget drop selection", () => {
  it("holds the preview near a boundary and switches after a clear distance advantage", () => {
    const targets = [{ x: 0, y: 0, index: 0 }, { x: 1, y: 0, index: 1 }] satisfies [WidgetDropTarget, WidgetDropTarget]
    let current: WidgetDropTarget | undefined = targets[0]
    for (const x of [105, 109, 104, 112]) {
      current = getClosestWidgetDropTarget(targets, { x: x / 212, y: 0 }, current)!
      expect(current).toBe(targets[0])
    }
    current = getClosestWidgetDropTarget(targets, { x: 113 / 212, y: 0 }, current)!
    expect(current).toBe(targets[1])
    expect(getClosestWidgetDropTarget(targets, { x: 103 / 212, y: 0 }, current)).toBe(current)
    expect(getClosestWidgetDropTarget(targets, { x: 99 / 212, y: 0 }, current)).toBe(targets[0])
  })

  it("retains the active insertion when different orders share a landing position", () => {
    const nodes = [{ id: "a", w: 1, h: 1 }, { id: "b", w: 1, h: 1 }, { id: "wide", w: 4, h: 1 }]
    const targets = getWidgetDropTargets(4, nodes, 2)
    expect(targets[1]!.index).toBe(1)
    expect(getClosestWidgetDropTarget(targets, { x: 0, y: 1 }, targets[1])).toBe(targets[1])
  })

  it("prefers the smallest order change when entering overlapping candidates afresh", () => {
    const nodes = [...Array.from({ length: 8 }, (_, index) => ({ id: String(index), w: 1, h: 1 })), { id: "wide", w: 4, h: 1 }]
    const targets = getWidgetDropTargets(4, nodes, 8)
    const target = getClosestWidgetDropTarget(targets, { x: 0, y: 1 })!
    expect(target.index).toBe(4)
  })

  it("ignores a stale preview after the column count changes", () => {
    const stale = { x: 0, y: 0, index: 0 }
    const targets = [{ x: 1, y: 0, index: 0 }]
    expect(getClosestWidgetDropTarget(targets, { x: 0, y: 0 }, stale)).toBe(targets[0])
    expect(getClosestWidgetDropTarget([], { x: 0, y: 0 }, stale)).toBeUndefined()
  })
})
