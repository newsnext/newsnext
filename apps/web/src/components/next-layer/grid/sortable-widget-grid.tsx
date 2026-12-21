import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { JSX } from "@solidjs/web"
import type { Accessor } from "solid-js"
import type { ResizeAxis, WidgetColumns, WidgetDropTarget, WidgetSlotFrame } from "./widget-layout"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { DndContext } from "@/hooks/use-dnd-context"
import { useI18n } from "@/hooks/use-i18n"
import { isSortableData } from "@/lib/board"
import { isDropWithin } from "@/lib/board/drop-target"
import { getClosestWidgetDropTarget, getMovedWidget, getResizedWidgetFrame, getResizedWidgetSize, getWidgetColumns, getWidgetDropTargets, getWidgetGridHeight, getWidgetGridLayout, getWidgetSlotFrame, WIDGET_COLUMN_WIDTH, WIDGET_GAP, WIDGET_ROW_HEIGHT } from "./widget-layout"

const stripHeight = 2 * WIDGET_ROW_HEIGHT - WIDGET_GAP

export interface SortableWidgetNode {
  id: string
  x?: number
  y?: number
  w: number
  h: number
  minW: number
  minH: number
}
interface SortableWidgetGridProps {
  renderItem: (node: Accessor<SortableWidgetNode>, visibilityRef: { current: HTMLElement | null }) => JSX.Element
  enabled: boolean
  label: string
  nodes: SortableWidgetNode[]
  onReady?: () => void
  onMove: (move: { liveWidgetId: string, beforeId: string | null }) => Promise<unknown>
  onResize: (size: { liveWidgetId: string, width?: number, height?: number }) => Promise<unknown>
}
interface DragSession {
  source: string
  original: SortableWidgetNode[]
  preview: SortableWidgetNode[]
  targets: WidgetDropTarget<SortableWidgetNode>[]
  target?: WidgetDropTarget<SortableWidgetNode>
  feedId: string
  columns: WidgetColumns
  grabX: number
  grabY: number
}
interface ResizeSession {
  source: string
  pointerId: number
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
  const containerRef = { current: null as HTMLDivElement | null }
  const [horizontal, setHorizontal] = createSignal(false)
  const [availableWidth, setAvailableWidth] = createSignal(0)
  const gridRef = { current: null as HTMLDivElement | null }
  const dragRef = { current: null as (DragSession | null) | null }
  const resizeRef = { current: null as (ResizeSession | null) | null }
  const scrollProgress = useScrollProgressContext()
  const [draft, setDraft] = createSignal<{
    source: string
    nodes: SortableWidgetNode[]
  } | null>(null)
  const [dragHeight, setDragHeight] = createSignal(0)
  const readyRef = { current: false }
  const [draggingId, setDraggingId] = createSignal<string | null>(null)
  const [resizingId, setResizingId] = createSignal<string | null>(null)
  const [resizePreview, setResizePreview] = createSignal<ResizePreview | null>(null)
  const [saveError, setSaveError] = createSignal<string | null>(null)
  const feedVersion = createMemo(() => JSON.stringify(props.nodes))
  createEffect(feedVersion, (version) => {
    if (dragRef.current && dragRef.current.source !== version) {
      dragRef.current = null
      setDraggingId(null)
      setDragHeight(0)
      setDraft(null)
    }
    if (resizeRef.current && resizeRef.current.source !== version) {
      resizeRef.current = null
      setResizingId(null)
      setResizePreview(null)
    }
  })
  const ordered = createMemo(() => draft()?.source === feedVersion() ? draft()!.nodes : props.nodes)
  const columns = createMemo<WidgetColumns>(() => horizontal() ? "horizontal" : getWidgetColumns(availableWidth(), ordered()))
  const layout = createMemo(() => getWidgetGridLayout(columns(), ordered()))
  const byId = createMemo(() => new Map(layout().map(node => [node.id, node])))
  const width = createMemo(() => {
    const count = columns()
    const units = count === "horizontal" ? layout().reduce((end, node) => Math.max(end, (node.x ?? 0) + node.w), 0) : count
    return units * WIDGET_COLUMN_WIDTH - WIDGET_GAP
  })
  const overflow = () => availableWidth() > 0 && width() > availableWidth()
  const height = createMemo(() => horizontal() ? stripHeight : Math.max(dragHeight(), getWidgetGridHeight(layout()), resizePreview() ? resizePreview()!.top + resizePreview()!.height : 0))
  onSettled(() => {
    const element = containerRef.current
    if (!element)
      return
    const narrow = window.matchMedia("(width < 40rem)")
    const syncLayout = () => setHorizontal(narrow.matches)
    syncLayout()
    narrow.addEventListener("change", syncLayout)
    setAvailableWidth(element.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (!entry)
        return
      setAvailableWidth(entry.contentRect.width)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      narrow.removeEventListener("change", syncLayout)
    }
  })
  createEffect(() => [availableWidth(), props.onReady] as const, ([currentAvailableWidth, currentOnReady]) => {
    if (currentAvailableWidth > 0 && !readyRef.current) {
      readyRef.current = true
      currentOnReady?.()
    }
  })
  const commit = (next: SortableWidgetNode[], save: () => Promise<unknown>) => {
    const change = { source: feedVersion(), nodes: next }
    setDraft(change)
    setSaveError(null)
    void save().catch((error: unknown) => {
      setSaveError(error instanceof Error ? error.message : i18n.t("saveWidgetLayoutFailed"))
    }).finally(() => {
      setDraft(current => current === change ? null : current)
    })
  }
  const onDragStart = (event: ElementEventBasePayload) => {
    if (!props.enabled || !isSortableData(event.source.data, "widget"))
      return
    const bounds = event.source.element.getBoundingClientRect()
    const targets = getWidgetDropTargets(columns(), layout(), event.source.data.id)
    dragRef.current = {
      source: feedVersion(),
      original: layout(),
      preview: layout(),
      feedId: event.source.data.id,
      columns: columns(),
      targets,
      target: targets[0],
      grabX: event.location.initial.input.clientX - bounds.left,
      grabY: event.location.initial.input.clientY - bounds.top,
    }
    setDragHeight(getWidgetGridHeight(layout()))
    setDraggingId(event.source.data.id)
  }
  const onDrag = (event: ElementEventBasePayload) => {
    const drag = dragRef.current
    const grid = gridRef.current
    if (!drag || !grid || drag.source !== feedVersion())
      return
    if (!isDropWithin(event, grid)) {
      drag.target = undefined
      if (drag.preview !== drag.original) {
        drag.preview = drag.original
        setDraft({ source: drag.source, nodes: drag.original })
      }
      return
    }
    if (drag.columns !== columns()) {
      drag.columns = columns()
      drag.targets = getWidgetDropTargets(columns(), drag.original, drag.feedId)
      drag.target = undefined
    }
    const bounds = grid.getBoundingClientRect()
    const target = getClosestWidgetDropTarget(drag.targets, {
      x: (event.location.current.input.clientX - drag.grabX - bounds.left) / WIDGET_COLUMN_WIDTH,
      y: (event.location.current.input.clientY - drag.grabY - bounds.top) / WIDGET_ROW_HEIGHT,
    }, { width: WIDGET_COLUMN_WIDTH, height: WIDGET_ROW_HEIGHT }, drag.target)
    if (!target || target === drag.target)
      return
    drag.target = target
    drag.preview = target.layout
    setDraft({ source: drag.source, nodes: drag.preview })
  }
  const onDrop = (args: ElementEventBasePayload) => {
    const drag = dragRef.current
    dragRef.current = null
    setDraggingId(null)
    setDragHeight(0)
    if (!drag)
      return
    const move = getMovedWidget(drag.original, drag.preview, drag.feedId)
    if (move && drag.source === feedVersion() && drag.target && isDropWithin(args, gridRef.current))
      commit(drag.preview, () => props.onMove(move))
    else
      setDraft(null)
  }
  const commitResize = (base: SortableWidgetNode[], node: SortableWidgetNode, delta: {
    x: number
    y: number
  }) => {
    const size = getResizedWidgetSize(node, delta)
    if (horizontal()) size.h = Math.min(2, size.h)
    const width = size.w === node.w ? undefined : size.w
    const height = size.h === node.h ? undefined : size.h
    if (width === undefined && height === undefined)
      return
    const next = base.map(candidate => candidate.id === node.id ? { ...candidate, ...size } : candidate)
    commit(next, () => props.onResize({ liveWidgetId: node.id, width, height }))
  }
  const startResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  }), node: SortableWidgetNode, axis: ResizeAxis) => {
    if (!props.enabled || event.button !== 0)
      return
    // Pointer capture owns resizing without moving keyboard focus to the edge handle.
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = { source: feedVersion(), original: layout(), node, axis, clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId }
    setResizingId(node.id)
  }
  const moveResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  })) => {
    const resize = resizeRef.current
    if (!resize || resize.source !== feedVersion())
      return
    // Follow the cursor in pixels; the committed span snaps back to whole cells on release.
    const preview = getResizedWidgetFrame(resize.node, width(), resize.axis, getResizeDelta(resize, event))
    if (horizontal()) {
      preview.height = Math.min(preview.height, stripHeight)
      preview.top = Math.min(preview.top, stripHeight - preview.height)
    }
    setResizePreview({ id: resize.node.id, ...preview })
  }
  const endResize = (event: (PointerEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  })) => {
    const resize = resizeRef.current
    resizeRef.current = null
    setResizingId(null)
    setResizePreview(null)
    if (!resize)
      return
    if (event.type === "pointercancel" || resize.source !== feedVersion()) {
      setDraft(null)
    } else {
      commitResize(resize.original, resize.node, getResizeDelta(resize, event))
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const keyResize = (event: (KeyboardEvent & {
    currentTarget: HTMLButtonElement
    target: Element
  }), node: SortableWidgetNode, axis: ResizeAxis) => {
    if (event.key === "Escape" && resizeRef.current) {
      event.preventDefault()
      event.stopPropagation()
      const activeResize = resizeRef.current
      setDraft(null)
      resizeRef.current = null
      setResizingId(null)
      setResizePreview(null)
      if (event.currentTarget.hasPointerCapture(activeResize.pointerId))
        event.currentTarget.releasePointerCapture(activeResize.pointerId)
      return
    }
    const x = axis !== "height" ? ({ ArrowLeft: -WIDGET_COLUMN_WIDTH, ArrowRight: WIDGET_COLUMN_WIDTH }[event.key]) ?? 0 : 0
    const y = axis !== "width" ? ({ ArrowUp: -WIDGET_ROW_HEIGHT, ArrowDown: WIDGET_ROW_HEIGHT }[event.key]) ?? 0 : 0
    if (!x && !y)
      return
    event.preventDefault()
    commitResize(layout(), node, { x, y })
  }
  return (
    <section aria-label={props.label} style={{ "padding-bottom": horizontal() ? undefined : `${WIDGET_ROW_HEIGHT}px` }}>
      {saveError() && <p role="alert" class="mb-3 text-sm text-destructive">{saveError()}</p>}
      <div
        ref={(element) => {
          containerRef.current = element
        }}
        class="widget-scroll-container board-scroll-row scrollbar-hidden max-sm:px-5"
        data-overflow={overflow() ? "true" : undefined}
      >
        <DndContext kind="widget" dropTargetRef={gridRef} verticalScrollRef={props.enabled ? scrollProgress.rootScrollContainerRef : undefined} horizontalScrollRef={props.enabled && overflow() ? containerRef : undefined} onDragStart={onDragStart} onDrag={onDrag} onDrop={onDrop}>
          <div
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
                // Scatter translates the inner wrapper. Observe the resting slot throughout entry.
                const visibilityRef = { current: null as HTMLDivElement | null }
                const node = createMemo(() => byId().get(original().id) ?? original())
                const frame = createMemo(() => resizePreview()?.id === node().id ? resizePreview() : getWidgetSlotFrame(node()))
                return (
                  <div
                    ref={(element) => {
                      visibilityRef.current = element
                    }}
                    role="listitem"
                    data-live-widget-id={original().id}
                    aria-posinset={layout().indexOf(node()) + 1}
                    aria-setsize={props.nodes.length}
                    class="widget-slot"
                    style={{
                      left: `${frame()!.left}px`,
                      top: `${frame()!.top}px`,
                      width: `${frame()!.width}px`,
                      height: `${frame()!.height}px`,
                    }}
                  >
                    <div data-widget-transition class="board-card relative h-full">
                      <div class={`h-full ${draggingId() === node().id ? "card-drag-placeholder" : ""}`}>
                        {props.renderItem(node, visibilityRef)}
                      </div>
                      {props.enabled && (["width", "height", "both"] as const).map(axis => (<button type="button" aria-label={axis === "both" ? i18n.t("resizeWidgetBoth") : axis === "width" ? i18n.t("resizeWidgetWidth") : i18n.t("resizeWidgetHeight")} class={`widget-resize-handle widget-resize-${axis}`} onPointerDown={event => startResize(event, node(), axis)} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={event => keyResize(event, node(), axis)} />))}
                    </div>
                  </div>
                )
              }}
            </For>
          </div>
        </DndContext>
      </div>
    </section>
  )
}
