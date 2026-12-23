import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import type { WidgetLayoutSpan } from "@/lib/widget/widget-host"
import { INSET_STEPS, SPACING } from "@newsnext/shared/theme"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For } from "solid-js"
import { thumbnailRows, thumbnailScale, thumbnailSize } from "./card-thumbnail"
import { clampWidgetWidth, getWidgetGridLayout, getWidgetSlotFrame } from "./next-layer/grid/widget-layout"
import "./board-folder.css"

export type BoardFolderItem = Board["color"] | { color: Board["color"], layout: WidgetLayoutSpan }
export type BoardFolderModel = Pick<Board, "id" | "name" | "color"> & {
  total: number
  preview: BoardFolderItem[]
}

export function liveCardFolder({ id, name, color, nowLayer }: Board): BoardFolderModel {
  return { id, name, color, total: nowLayer.liveCards.length, preview: nowLayer.liveCards.slice(0, 8).map(card => card.source.color) }
}

// Four 32 × 40 thumbnails per row, with the same gutter on both axes.
const canvasWidth = 4 * 32 + 3 * SPACING
export const folderCanvasHeight = 2 * 40 + SPACING
const canvasInset = INSET_STEPS.reading * SPACING
export const folderWidth = canvasWidth + 2 * canvasInset
export const folderRowHeight = folderCanvasHeight + 2 * canvasInset + 20 + 4 * SPACING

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
    return { x: 0, y: 0, w: clampWidgetWidth(width), h: Math.min(thumbnailRows, height) }
  })
  const frames = getWidgetGridLayout(8, nodes).map(node => ({
    ...getWidgetSlotFrame(node),
    visible: node.y + node.h <= thumbnailRows,
  }))
  const visible = frames.filter(frame => frame.visible)
  const left = (canvasWidth - Math.max(0, ...visible.map(frame => frame.left + frame.width)) * thumbnailScale) / 2
  const top = (folderCanvasHeight - Math.max(0, ...visible.map(frame => frame.top + frame.height)) * thumbnailScale) / 2
  return frames.map(frame => ({
    ...thumbnailSize(frame),
    transform: `translate(${left + frame.left * thumbnailScale}px, ${frame.visible ? top + frame.top * thumbnailScale : folderCanvasHeight + SPACING}px)`,
  }))
}

export function FolderPreview(props: { name: string, total?: number, children: JSX.Element }) {
  return (
    <span data-folder-preview class="flex flex-col">
      <span class="flex flex-1 justify-between gap-2">
        <span data-folder-name class="relative flex items-center px-(--inset-reading) py-2 text-[15px] leading-5 font-medium text-balance wrap-anywhere">{props.name}</span>
        {props.total !== undefined && <span data-folder-count class="shrink-0 self-center pr-3 text-[13px] font-medium text-foreground/75 tabular-nums">{String(props.total)}</span>}
      </span>
      <span data-folder-canvas aria-hidden="true">{props.children}</span>
    </span>
  )
}

export function BoardFolder(props: {
  board: BoardFolderModel
  over: boolean
  incoming: BoardFolderItem
  elementRef?: (node: HTMLDivElement) => void
  label?: string
}) {
  // The slot always uses the incoming layout, including during a quick
  // enter/leave. Only the existing thumbnails move to make room.
  const resting = createMemo(() => typeof props.incoming === "string" ? undefined : widgetFrames(props.board.preview))
  const expanded = createMemo(() => typeof props.incoming === "string" ? undefined : widgetFrames([props.incoming, ...props.board.preview]))
  const position = (index: number, incoming: boolean) => (incoming ? expanded() : resting())?.[index] ?? {
    transform: previewPosition(index, props.board.preview.length + Number(incoming)),
  }
  return (
    <div
      ref={node => props.elementRef?.(node)}
      role="group"
      aria-label={props.label ?? props.board.name}
      data-board-folder={props.board.id}
      data-over={props.over ? "" : undefined}
      class={cn("flex shrink-0", props.board.color)}
      style={{ width: `${folderWidth}px` }}
    >
      <FolderPreview name={props.board.name} total={props.board.total}>
        <span class="relative block overflow-hidden" style={{ height: `${folderCanvasHeight}px` }}>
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
        </span>
      </FolderPreview>
    </div>
  )
}
