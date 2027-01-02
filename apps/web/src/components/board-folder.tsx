import type { JSX } from "@solidjs/web"
import type { Board, LiveWidgetLayout } from "@/lib/board"
import { INSET_STEPS, SPACING } from "@newsnext/shared/theme"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For, onSettled } from "solid-js"
import { thumbnailRows, thumbnailScale, thumbnailSize } from "./card-thumbnail"
import { clampWidgetWidth, getWidgetGridLayout, getWidgetSlotFrame } from "./next-layer/grid/widget-layout"
import "./board-folder.css"

export type BoardFolderItem = Board["color"] | { color: Board["color"], layout: LiveWidgetLayout }
export type BoardFolderModel = Pick<Board, "id" | "name" | "color"> & {
  total: number
  preview: BoardFolderItem[]
}

export function liveCardFolder({ id, name, color, nowLayer }: Board): BoardFolderModel {
  return { id, name, color, total: nowLayer.liveCards.length, preview: nowLayer.liveCards.slice(0, 8).map(card => card.source.color) }
}

// Four 32 × 40 thumbnails per row, with the same gutter on both axes.
const canvasWidth = 4 * 32 + 3 * SPACING
const canvasHeight = 2 * 40 + SPACING
const canvasInset = INSET_STEPS.reading * SPACING
const folderWidth = canvasWidth + 2 * canvasInset
export const folderStripInset = 3 * SPACING
export const folderRowHeight = canvasHeight + 2 * canvasInset + 20 + 4 * SPACING

export function folderStripWidth(count: number) {
  return Math.min(count, 4) * (folderWidth + folderStripInset) + folderStripInset
}

interface BoardFolderDropTarget {
  label: (board: BoardFolderModel) => string
  register: (element: HTMLDivElement, boardId: string) => () => void
}

export function BoardFolderStrip(props: {
  boards: BoardFolderModel[]
  incoming: BoardFolderItem
  overBoardId?: string
  label: string
  ref: JSX.Ref<HTMLDivElement>
  rowRef?: (node: HTMLDivElement) => void
  dropTarget?: BoardFolderDropTarget
  children?: JSX.Element
}) {
  return (
    <div
      class="relative flex h-full gap-(--drag-inset) p-(--drag-inset)"
      style={{ "--drag-inset": `${folderStripInset}px`, "--radius-shell": "calc(var(--radius-island) - var(--drag-inset))" }}
      onClick={event => event.stopPropagation()}
    >
      {props.boards.length > 0 && (
        <div ref={props.ref} data-folder-scroll class="min-w-0 flex-1 overflow-auto scrollbar-hidden">
          <div ref={props.rowRef} class="flex w-max gap-(--drag-inset)" role="group" aria-label={props.label}>
            <For each={props.boards} keyed={board => board.id}>
              {board => <BoardFolder board={board()} incoming={props.incoming} over={props.overBoardId === board().id} dropTarget={props.dropTarget} />}
            </For>
          </div>
        </div>
      )}
      {props.children}
    </div>
  )
}

// Mirror the centered rows of the Now layer in a four-column viewport.
function previewPosition(index: number, count: number) {
  const row = Math.floor(index / 4)
  const columns = Math.min(4, count - row * 4)
  const x = (index % 4 + (4 - columns) / 2) * (32 + SPACING)
  const y = (count <= 4 ? 0.5 : row) * (40 + SPACING)
  return `translate(${x}px, ${y}px)`
}

function itemColor(item: BoardFolderItem) {
  return typeof item === "string" ? item : item.color
}

// The 140 × 84 preview fits eight half-card columns and four half-card rows.
// Scale the real grid gutters along with the cards and center the visible frames.
function widgetFrames(items: BoardFolderItem[]) {
  const nodes = items.map((item) => {
    const { width, height } = typeof item === "string" ? { width: 2, height: 2 } : item.layout
    return { w: clampWidgetWidth(width), h: Math.min(thumbnailRows, height) }
  })
  const frames = getWidgetGridLayout(8, nodes).map(node => ({
    ...getWidgetSlotFrame(node),
    visible: node.y + node.h <= thumbnailRows,
  }))
  const visible = frames.filter(frame => frame.visible)
  const left = (canvasWidth - Math.max(0, ...visible.map(frame => frame.left + frame.width)) * thumbnailScale) / 2
  const top = (canvasHeight - Math.max(0, ...visible.map(frame => frame.top + frame.height)) * thumbnailScale) / 2
  return frames.map(frame => ({
    ...thumbnailSize(frame),
    transform: `translate(${left + frame.left * thumbnailScale}px, ${frame.visible ? top + frame.top * thumbnailScale : canvasHeight + SPACING}px)`,
  }))
}

function BoardFolder(props: {
  board: BoardFolderModel
  over: boolean
  incoming: BoardFolderItem
  dropTarget?: BoardFolderDropTarget
}) {
  let element: HTMLDivElement | undefined
  onSettled(() => element && props.dropTarget?.register(element, props.board.id))
  // The slot always uses the incoming layout, including during a quick
  // enter/leave. Only the existing thumbnails move to make room.
  const resting = createMemo(() => typeof props.incoming === "string" ? undefined : widgetFrames(props.board.preview))
  const expanded = createMemo(() => typeof props.incoming === "string" ? undefined : widgetFrames([props.incoming, ...props.board.preview]))
  const position = (index: number, incoming: boolean) => (incoming ? expanded() : resting())?.[index] ?? {
    transform: previewPosition(index, props.board.preview.length + Number(incoming)),
  }
  return (
    <div
      ref={element}
      role="group"
      aria-label={props.dropTarget?.label(props.board) ?? props.board.name}
      data-board-folder={props.board.id}
      data-over={props.over ? "" : undefined}
      class={cn("flex shrink-0 flex-col", props.board.color)}
      style={{ width: `${folderWidth}px` }}
    >
      <div class="flex flex-1 justify-between gap-2">
        <span data-folder-name class="relative flex items-center px-(--inset-reading) py-2 text-[15px] leading-5 font-medium text-balance wrap-anywhere">{props.board.name}</span>
        <span data-folder-count class="shrink-0 self-center pr-3 text-[13px] font-medium text-foreground/75 tabular-nums">{String(props.board.total)}</span>
      </div>
      <div data-folder-canvas aria-hidden="true">
        <div class="relative overflow-hidden" style={{ height: `${canvasHeight}px` }}>
          <span
            data-folder-slot
            data-short={typeof props.incoming !== "string" && props.incoming.layout.height === 1 ? "" : undefined}
            class={itemColor(props.incoming)}
            style={position(0, true)}
          />
          <For each={props.board.preview}>
            {(item, index) => (
              <span
                data-folder-thumbnail
                data-short={typeof item !== "string" && item.layout.height === 1 ? "" : undefined}
                class={itemColor(item)}
                style={position(index() + Number(props.over), props.over)}
              />
            )}
          </For>
        </div>
      </div>
    </div>
  )
}
