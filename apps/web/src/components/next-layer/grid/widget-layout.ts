import { MIN_WIDGET_WIDTH } from "@newsnext/sdk/models"
import { BOARD_GAP_STEPS, SPACING } from "@newsnext/shared/theme"

export const WIDGET_GAP = BOARD_GAP_STEPS.compact * SPACING
// Split the 400 × 500 LiveCard footprint, including its gutter, into two units.
export const WIDGET_COLUMN_WIDTH = (400 + WIDGET_GAP) / 2
export const WIDGET_ROW_HEIGHT = (500 + WIDGET_GAP) / 2
const MAX_WIDGET_WIDTH = 4
const MAX_WIDGET_HEIGHT = 100
export type WidgetColumns = number | "horizontal"
export type ResizeAxis = "width" | "height" | "both"
interface WidgetSpan {
  w: number
  h: number
}
interface Point {
  x: number
  y: number
}
interface ResizableWidget extends WidgetSpan {
  minW: number
  minH: number
}
export interface SortableWidgetNode extends ResizableWidget {
  id: string
}
export interface WidgetSlotFrame {
  height: number
  left: number
  top: number
  width: number
}
export function widgetHeight(rows: number) {
  return rows * WIDGET_ROW_HEIGHT - WIDGET_GAP
}
function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}
// Manifest, persisted, and rendered sizes all use half-LiveCard units.
export function clampWidgetWidth(width: number): number {
  return clamp(Math.round(width), MIN_WIDGET_WIDTH, MAX_WIDGET_WIDTH)
}
// Slots and pointer resize previews share one pixel frame derived from grid spans.
export function getWidgetSlotFrame(node: WidgetSpan & Partial<Point>): WidgetSlotFrame {
  return {
    left: (node.x ?? 0) * WIDGET_COLUMN_WIDTH,
    top: (node.y ?? 0) * WIDGET_ROW_HEIGHT,
    width: node.w * WIDGET_COLUMN_WIDTH - WIDGET_GAP,
    height: widgetHeight(node.h),
  }
}
// Bottom edge of the packed layout, shared by grid sizing and drag placeholders.
export function getWidgetGridHeight(nodes: readonly { y: number, h: number }[]): number {
  const rows = nodes.reduce((bottom, node) => Math.max(bottom, node.y + node.h), 0)
  return rows ? widgetHeight(rows) : 0
}
// Pointer resizing tracks the cursor in pixels within manifest minimums, the
// two-card width, and the grid's right edge; committing snaps the span to cells.
export function getResizedWidgetFrame(node: ResizableWidget & Partial<Point>, gridWidth: number, axis: ResizeAxis, delta: Point): WidgetSlotFrame {
  const frame = getWidgetSlotFrame(node)
  const minWidth = node.minW * WIDGET_COLUMN_WIDTH - WIDGET_GAP
  const maxWidth = Math.min(MAX_WIDGET_WIDTH * WIDGET_COLUMN_WIDTH - WIDGET_GAP, gridWidth - frame.left)
  const minHeight = widgetHeight(node.minH)
  const maxHeight = widgetHeight(MAX_WIDGET_HEIGHT)
  return {
    ...frame,
    width: axis === "height" ? frame.width : clamp(frame.width + delta.x, minWidth, maxWidth),
    height: axis === "width" ? frame.height : clamp(frame.height + delta.y, minHeight, maxHeight),
  }
}
export function getWidgetColumns(availableWidth: number, nodes: readonly { w: number }[]): number {
  const fitting = Math.min(8, Math.max(2, Math.floor((availableWidth + WIDGET_GAP) / (WIDGET_COLUMN_WIDTH * 2)) * 2))
  const minimum = Math.max(2, ...nodes.map(node => Math.ceil(node.w / 2) * 2))
  return Math.max(fitting, minimum)
}
export function getResizedWidgetSize(initial: ResizableWidget, delta: Point): WidgetSpan {
  return {
    w: Math.max(initial.minW, clampWidgetWidth(initial.w + Math.round(delta.x / WIDGET_COLUMN_WIDTH))),
    h: clamp(initial.h + Math.round(delta.y / WIDGET_ROW_HEIGHT), initial.minH, MAX_WIDGET_HEIGHT),
  }
}
// Packing never backfills. Probe a potential insertion without advancing the cursor.
function createWidgetPacker(columns: WidgetColumns) {
  if (columns === "horizontal") {
    let left = 0
    let right = 0
    let halfOpen = false
    return (node: WidgetSpan, mode: "place" | "probe" = "place") => {
      const h = Math.min(2, node.h)
      const y = halfOpen && h === 1 ? 1 : 0
      const x = y === 0 ? right : left
      if (mode === "place") {
        left = x
        right = Math.max(right, x + node.w)
        halfOpen = y === 0 && h === 1
      }
      return { x, y, h }
    }
  }
  // With a forward-only cursor the bottom of each column is sufficient.
  const bottoms = Array.from({ length: columns }, () => 0)
  let cursor = 0
  return ({ w, h }: WidgetSpan, mode: "place" | "probe" = "place") => {
    if (w > columns)
      throw new RangeError("Widget width exceeds the grid column count")
    let cell = cursor
    let x: number
    let y: number
    do {
      x = cell % columns
      y = Math.floor(cell / columns)
      cell++
    } while (x + w > columns || bottoms.some((bottom, i) => i >= x && i < x + w && bottom > y))
    if (mode === "place") {
      cursor = y * columns + x + w
      bottoms.fill(y + h, x, x + w)
    }
    return { x, y, h }
  }
}
export function getWidgetGridLayout<T extends WidgetSpan>(columns: WidgetColumns, nodes: readonly T[]): (T & Point)[] {
  const place = createWidgetPacker(columns)
  return nodes.map(node => ({ ...node, ...place(node) }))
}
export interface WidgetDropTarget extends Point {
  index: number
}
// Each candidate depends only on the preceding items. Keep one cursor and one
// point per insertion instead of retaining every permutation of the grid.
export function getWidgetDropTargets(columns: WidgetColumns, nodes: readonly WidgetSpan[], from: number): WidgetDropTarget[] {
  const source = nodes[from]
  if (!source) return []
  const place = createWidgetPacker(columns)
  const targets: WidgetDropTarget[] = []
  for (let index = 0; index < nodes.length; index++) {
    const { x, y } = place(source, "probe")
    targets.push({ index, x, y })
    const next = nodes[index < from ? index : index + 1]
    if (next) place(next)
  }
  return targets.sort((a, b) => Math.abs(a.index - from) - Math.abs(b.index - from))
}
export function getClosestWidgetDropTarget(targets: readonly WidgetDropTarget[], position: Point, current?: WidgetDropTarget): WidgetDropTarget | undefined {
  const distanceTo = (target: WidgetDropTarget) => Math.hypot((target.x - position.x) * WIDGET_COLUMN_WIDTH, (target.y - position.y) * WIDGET_ROW_HEIGHT)
  let closest: WidgetDropTarget | undefined
  let closestDistance = Number.POSITIVE_INFINITY
  for (const target of targets) {
    const distance = distanceTo(target)
    if (distance < closestDistance) {
      closest = target
      closestDistance = distance
    }
  }
  // Require a meaningful advantage before switching; identical landing positions
  // retain the current preview even when they represent different insertion orders.
  if (current && targets.includes(current) && distanceTo(current) <= closestDistance + 12)
    return current
  return closest
}
