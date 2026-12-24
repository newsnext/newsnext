import type { BoardFolderModel } from "@/components/board-folder"
import type { CardDropDestination } from "@/lib/board/card-drop-target"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { createEffect, createSignal } from "solid-js"
import { animateCardPlacement } from "@/components/card-shell/drag-preview"
import { CardDragTargets, getCardDragMenuHeight, getCardDragMenuWidth } from "@/components/header/title-island/card-drag"
import { getCardDropDestination } from "@/lib/board/card-drop-target"
import { DndContext } from "@/hooks/use-dnd-context"
import { useSortable } from "@/hooks/use-sortable"
import { CardDetailsSample } from "./live-cards"
import { Section, State, StateGrid } from "./section"

const boards: BoardFolderModel[] = [
  { id: "combined", name: "综合", color: "amber", total: 6, preview: ["blue", "red", "orange", "teal", "purple", "green"] },
  { id: "reading", name: "稍后阅读", color: "blue", total: 2, preview: ["blue", "teal"] },
  { id: "design", name: "产品与设计", color: "purple", total: 0, preview: [] },
  { id: "science", name: "科学与人工智能研究动态", color: "green", total: 1, preview: ["green"] },
  { id: "work", name: "工作", color: "slate", total: 2, preview: ["slate", "pink"] },
]

const widgetBoards: BoardFolderModel[] = [
  { id: "market", name: "市场", color: "amber", total: 6, preview: [
    { color: "amber", layout: { width: 4, height: 2 } },
    { color: "teal", layout: { width: 2, height: 1 } },
    { color: "green", layout: { width: 2, height: 1 } },
    { color: "blue", layout: { width: 4, height: 1 } },
    { color: "purple", layout: { width: 3, height: 2 } },
    { color: "pink", layout: { width: 2, height: 2 } },
  ] },
  { id: "tools", name: "工具", color: "blue", total: 3, preview: [
    { color: "purple", layout: { width: 2, height: 3 } },
    { color: "teal", layout: { width: 3, height: 1 } },
    { color: "orange", layout: { width: 3, height: 2 } },
  ] },
]

function SampleCard() {
  const sortable = useSortable(() => ({ kind: "card", boardId: "source", id: "sample" }))
  return (
    <div ref={sortable.setNodeRef} class="w-full max-w-100 select-none">
      <CardDetailsSample state="Front" dragHandleRef={sortable.dragHandleRef} />
    </div>
  )
}

function CardDragIslandSample(props: { widgets?: boolean, destination?: CardDropDestination, overflow?: boolean, onlyBoard?: boolean, interactive?: boolean }) {
  const sampleBoards = props.widgets ? widgetBoards : boards.slice(0, props.onlyBoard ? 0 : props.overflow ? 5 : 2)
  const menuWidth = getCardDragMenuWidth(sampleBoards.length)
  const [container, setContainer] = createSignal<HTMLDivElement | null>(null)
  const [width, setWidth] = createSignal(menuWidth)
  const [rowHeight, setRowHeight] = createSignal<number>()
  const height = () => getCardDragMenuHeight(sampleBoards.length, rowHeight())
  const [over, setOver] = createSignal<CardDropDestination>()
  const [result, setResult] = createSignal("")
  createEffect(container, (element) => {
    if (!element)
      return
    const update = () => setWidth(Math.min(menuWidth, element.clientWidth))
    const observer = new ResizeObserver(update)
    observer.observe(element)
    update()
    return () => observer.disconnect()
  })
  return (
    <>
      <div ref={setContainer} class="relative w-full" style={{ height: `${height()}px` }}>
        <DynamicIsland
          top={0}
          expanded={{
            shapeOnly: true,
            get width() {
              return width()
            },
            get height() {
              return height()
            },
            get content() {
              return <CardDragTargets boards={sampleBoards} incoming={props.widgets ? { color: "blue", layout: { width: 3, height: 1 } } : "blue"} onRowHeight={setRowHeight} destination={over() ?? props.destination} />
            },
          }}
        />
      </div>
      {props.interactive && (
        <div class="flex flex-col items-center gap-2 p-3">
          <output class="min-h-5 text-sm">{result() || "Drag the card header to a destination"}</output>
          <DndContext
            kind="card"
            onDrag={event => setOver(getCardDropDestination(event))}
            onDrop={(event) => {
              const target = getCardDropDestination(event)
              const placement = target?.kind === "board" && animateCardPlacement(event, target.boardId)
              if (placement) {
                setOver(target)
                const clear = () => {
                  if (over() === target) setOver(undefined)
                }
                void placement.finished.then(clear, clear)
              } else {
                setOver(undefined)
              }
              setResult(target?.kind === "board" ? sampleBoards.find(board => board.id === target.boardId)?.name ?? "" : target?.kind ?? "")
            }}
          >
            <SampleCard />
          </DndContext>
        </div>
      )}
    </>
  )
}

export function IslandCardDrag() {
  return (
    <Section title="Card drag destinations">
      <StateGrid wide>
        <State flush title="Dragging · destination Boards"><CardDragIslandSample /></State>
        <State flush title="Release to move"><CardDragIslandSample destination={{ kind: "board", boardId: "combined" }} /></State>
        <State flush title="Widget sizes"><CardDragIslandSample widgets destination={{ kind: "board", boardId: "tools" }} /></State>
        <State flush title="Release to delete"><CardDragIslandSample destination={{ kind: "trash" }} /></State>
        <State flush title="Drag sample · horizontal scroll"><CardDragIslandSample interactive overflow /></State>
        <State flush title="Only one Board · delete only"><CardDragIslandSample onlyBoard /></State>
      </StateGrid>
    </Section>
  )
}
