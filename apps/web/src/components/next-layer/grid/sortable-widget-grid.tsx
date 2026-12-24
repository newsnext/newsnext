import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { JSX } from "@solidjs/web"
import type { Accessor } from "solid-js"
import type { LayoutMove } from "@/hooks/use-board-layout-draft"
import type { ResizeAxis, SortableWidgetNode, WidgetColumns, WidgetDropTarget, WidgetSlotFrame } from "./widget-layout"
import type { BoardSlotRef } from "@/components/board-view/board-item"
import type { BoardViewport } from "@/components/board-view/layer-layout"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { BoardItem } from "@/components/board-view/board-item"
import { useBoardLayoutDraft } from "@/hooks/use-board-layout-draft"
import { DndContext } from "@/hooks/use-dnd-context"
import { useI18n } from "@/hooks/use-i18n"
import { isSortableData } from "@/lib/board"
import { getDropPosition } from "@/lib/board/drop-target"
import { getClosestWidgetDropTarget, getResizedWidgetFrame, getResizedWidgetSize, getWidgetColumns, getWidgetDropTargets, getWidgetGridHeight, getWidgetGridLayout, getWidgetSlotFrame, WIDGET_COLUMN_WIDTH, WIDGET_GAP, WIDGET_ROW_HEIGHT, widgetHeight } from "./widget-layout"

const stripHeight = widgetHeight(2)

interface SortableWidgetGridProps {
  viewport: BoardViewport
  renderItem: (node: Accessor<SortableWidgetNode>, visibilityRef: BoardSlotRef) => JSX.Element
  label: string
  nodes: SortableWidgetNode[]
  onMove: (liveWidgetId: string, beforeId: string | null) => Promise<unknown>
  onResize: (size: { liveWidgetId: string, width?: number, height?: number }) => Promise<unknown>
}
interface DragSession extends LayoutMove<SortableWidgetNode> {
  targets: WidgetDropTarget[]
  target?: WidgetDropTarget
  columns: WidgetColumns
  grabX: number
  grabY: number
}
interface ResizeSession {
  source: SortableWidgetNode[]
  pointerId: number
  handle: HTMLButtonElement
  original: SortableWidgetNode[]
  node: SortableWidgetNode
  axis: ResizeAxis
  clientX: number
  clientY: number
}
interface ResizePreview extends WidgetSlotFrame {
  id: string
}
function getResizeDelta(session: ResizeSession, event: {
  clientX: number
  clientY: number
}): {
  x: number
  y: number
} {
  return {
    x: session.axis === "height" ? 0 : event.clientX - session.clientX,
    y: session.axis === "width" ? 0 : event.clientY - session.clientY,
  }
}
export function SortableWidgetGrid(props: SortableWidgetGridProps) {
  const i18n = useI18n()
  const [availableWidth, setAvailableWidth] = createSignal(0)
  const gridRef = { current: null as HTMLOListElement | null }
  let dragSession: DragSession | undefined
  let resizeSession: ResizeSession | undefined
  const order = useBoardLayoutDraft(() => props.nodes, () => props.viewport.editable, () => i18n.t("saveWidgetLayoutFailed"))
  const [dragHeight, setDragHeight] = createSignal(0)
  let measured = false
  const [draggingId, setDraggingId] = createSignal<string | null>(null)
  const [resizingId, setResizingId] = createSignal<string | null>(null)
  const [resizePreview, setResizePreview] = createSignal<ResizePreview | null>(null)
  const finishResize = () => {
    const resize = resizeSession
    resizeSession = undefined
    setResizingId(null)
    setResizePreview(null)
    if (resize?.handle.hasPointerCapture(resize.pointerId))
      resize.handle.releasePointerCapture(resize.pointerId)
  }
  createEffect(order.source, (source) => {
    if (dragSession && dragSession.source !== source) {
      dragSession = undefined
      setDraggingId(null)
      setDragHeight(0)
    }
    if (resizeSession && resizeSession.source !== source)
      finishResize()
  })
  const columns = createMemo<WidgetColumns>(() => props.viewport.horizontal ? "horizontal" : getWidgetColumns(availableWidth(), order.items()))
  const layout = createMemo(() => getWidgetGridLayout(columns(), order.items()))
  const byId = createMemo(() => new Map(layout().map((node, index) => [node.id, { node, position: index + 1 }])))
  const width = createMemo(() => {
    const count = columns()
    const units = count === "horizontal" ? layout().reduce((end, node) => Math.max(end, node.x + node.w), 0) : count
    return units * WIDGET_COLUMN_WIDTH - WIDGET_GAP
  })
  const overflow = () => availableWidth() > 0 && width() > availableWidth()
  const height = createMemo(() => props.viewport.horizontal ? stripHeight : Math.max(dragHeight(), getWidgetGridHeight(layout()), resizePreview() ? resizePreview()!.top + resizePreview()!.height : 0))
  onSettled(() => {
    const element = props.viewport.current
    if (!element)
      return
    setAvailableWidth(element.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (!entry)
        return
      setAvailableWidth(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  })
  createEffect(availableWidth, (width) => {
    if (width <= 0 || measured) return
    measured = true
    props.viewport.onLayoutReady()
  })
  const onDragStart = (event: ElementEventBasePayload) => {
    const target = event.source.data
    if (resizeSession || !isSortableData(target, "widget")) return
    const move = order.beginMove(target, node => node.id, props.onMove)
    if (!move) return
    const bounds = event.source.element.getBoundingClientRect()
    const targets = getWidgetDropTargets(columns(), move.original, move.index)
    dragSession = {
      ...move,
      columns: columns(),
      targets,
      target: targets[0],
      grabX: event.location.initial.input.clientX - bounds.left,
      grabY: event.location.initial.input.clientY - bounds.top,
    }
    setDragHeight(getWidgetGridHeight(layout()))
    setDraggingId(target.id)
  }
  const onDrag = (event: ElementEventBasePayload) => {
    const drag = dragSession
    const grid = gridRef.current
    if (!drag || !grid || drag.source !== order.source())
      return
    const pointer = getDropPosition(event, grid)
    if (!pointer) {
      drag.target = undefined
      return drag.preview()
    }
    if (drag.columns !== columns()) {
      drag.columns = columns()
      drag.targets = getWidgetDropTargets(columns(), drag.original, drag.index)
      drag.target = undefined
    }
    const target = getClosestWidgetDropTarget(drag.targets, {
      x: (pointer.x - drag.grabX) / WIDGET_COLUMN_WIDTH,
      y: (pointer.y - drag.grabY) / WIDGET_ROW_HEIGHT,
    }, drag.target)
    if (!target || target === drag.target)
      return
    drag.target = target
    drag.preview(target.index)
  }
  const onDrop = (args: ElementEventBasePayload) => {
    const drag = dragSession
    dragSession = undefined
    setDraggingId(null)
    setDragHeight(0)
    drag?.drop(!!drag.target && !!getDropPosition(args, gridRef.current))
  }
  const commitResize = (base: SortableWidgetNode[], node: SortableWidgetNode, delta: {
    x: number
    y: number
  }) => {
    const size = getResizedWidgetSize(node, delta)
    if (props.viewport.horizontal) size.h = Math.min(2, size.h)
    const width = size.w === node.w ? undefined : size.w
    const height = size.h === node.h ? undefined : size.h
    if (width === undefined && height === undefined)
      return
    const next = base.map(candidate => candidate.id === node.id
      ? { ...candidate, w: width ?? candidate.w, h: height ?? candidate.h }
      : candidate)
    void order.commit(next, () => props.onResize({ liveWidgetId: node.id, width, height }))
  }
  const startResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  }), node: SortableWidgetNode, axis: ResizeAxis) => {
    const source = order.source()
    if (!source || dragSession || resizeSession || event.button !== 0)
      return
    // Pointer capture owns resizing without moving keyboard focus to the edge handle.
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeSession = { source, handle: event.currentTarget, original: order.items(), node, axis, clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId }
    setResizingId(node.id)
  }
  const moveResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  })) => {
    const resize = resizeSession
    if (!resize || resize.pointerId !== event.pointerId || resize.source !== order.source())
      return
    // Follow the cursor in pixels; the committed span snaps back to whole cells on release.
    const preview = getResizedWidgetFrame(resize.node, width(), resize.axis, getResizeDelta(resize, event))
    if (props.viewport.horizontal) {
      preview.height = Math.min(preview.height, stripHeight)
      preview.top = Math.min(preview.top, stripHeight - preview.height)
    }
    setResizePreview({ id: resize.node.id, ...preview })
  }
  const endResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  })) => {
    const resize = resizeSession
    if (!resize || resize.pointerId !== event.pointerId) return
    finishResize()
    if (event.type === "pointerup" && resize.source === order.source())
      commitResize(resize.original, resize.node, getResizeDelta(resize, event))
  }
  // Pointer capture intentionally leaves focus on the previous control.
  createEffect(resizingId, (id) => {
    if (!id) return
    const cancel = (event: KeyboardEvent) => {
      if (!resizeSession || event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      finishResize()
    }
    window.addEventListener("keydown", cancel, true)
    return () => window.removeEventListener("keydown", cancel, true)
  })
  const keyResize = (event: (KeyboardEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  }), node: SortableWidgetNode, axis: ResizeAxis) => {
    if (!order.source() || resizeSession || dragSession) return
    const x = axis !== "height" ? ({ ArrowLeft: -WIDGET_COLUMN_WIDTH, ArrowRight: WIDGET_COLUMN_WIDTH }[event.key]) ?? 0 : 0
    const y = axis !== "width" ? ({ ArrowUp: -WIDGET_ROW_HEIGHT, ArrowDown: WIDGET_ROW_HEIGHT }[event.key]) ?? 0 : 0
    if (!x && !y)
      return
    event.preventDefault()
    commitResize(order.items(), node, { x, y })
  }
  return (
    <section aria-label={props.label} data-board-overflow={overflow() ? "true" : undefined} style={{ "padding-bottom": props.viewport.horizontal ? undefined : `${WIDGET_ROW_HEIGHT}px` }}>
      {order.error && <p role="alert" class="mb-3 text-sm text-destructive">{order.error}</p>}
      <DndContext
        kind="widget"
        dropTargetRef={gridRef}
        verticalScrollRef={props.viewport.verticalScrollRef}
        horizontalScrollRef={props.viewport.editable && overflow() ? props.viewport : undefined}
        onDragStart={onDragStart}
        onDrag={onDrag}
        onDrop={onDrop}
      >
        <ol
          ref={(element) => {
            gridRef.current = element
          }}
          role="list"
          class="widget-grid"
          data-interacting={draggingId() || resizingId() ? "true" : undefined}
          data-resizing={resizingId() ? "true" : undefined}
          style={{ width: `${width()}px`, height: `${height()}px` }}
        >
          <For each={props.nodes} keyed={value => value.id}>
            {(original) => {
              const placed = () => byId().get(original().id)
              const node = createMemo(() => placed()?.node ?? original())
              const frame = createMemo(() => {
                const preview = resizePreview()
                return preview?.id === node().id ? preview : getWidgetSlotFrame(node())
              })
              return (
                <BoardItem
                  kind="widget"
                  id={original().id}
                  dragging={draggingId() === node().id}
                  position={placed()?.position}
                  count={props.nodes.length}
                  class="widget-slot"
                  style={{
                    left: `${frame().left}px`,
                    top: `${frame().top}px`,
                    width: `${frame().width}px`,
                    height: `${frame().height}px`,
                  }}
                  controls={props.viewport.editable && (["width", "height", "both"] as const).map(axis => (
                    <button
                      type="button"
                      aria-label={axis === "both" ? i18n.t("resizeWidgetBoth") : axis === "width" ? i18n.t("resizeWidgetWidth") : i18n.t("resizeWidgetHeight")}
                      class={`widget-resize-handle widget-resize-${axis}`}
                      onPointerDown={event => startResize(event, node(), axis)}
                      onPointerMove={moveResize}
                      onPointerUp={endResize}
                      onPointerCancel={endResize}
                      onLostPointerCapture={endResize}
                      onKeyDown={event => keyResize(event, node(), axis)}
                    />
                  ))}
                >
                  {slot => props.renderItem(node, slot)}
                </BoardItem>
              )
            }}
          </For>
        </ol>
      </DndContext>
    </section>
  )
}
