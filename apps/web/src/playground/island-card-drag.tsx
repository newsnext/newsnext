import type { CardDropDestination } from "@/lib/board/card-drop-target"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { createEffect, createSignal } from "solid-js"
import { CARD_DRAG_MENU_WIDTH, CardDragTargets, getCardDragMenuHeight } from "@/components/header/title-island/card-drag"
import { Section, State, StateGrid } from "./section"

const boards = [
  { id: "ai", name: "AI" },
  { id: "combined", name: "综合" },
  { id: "reading", name: "稍后阅读" },
]

function CardDragIslandSample(props: { destination?: CardDropDestination, overflow?: boolean, onlyBoard?: boolean }) {
  const [container, setContainer] = createSignal<HTMLDivElement | null>(null)
  const [width, setWidth] = createSignal(CARD_DRAG_MENU_WIDTH)
  const sampleBoards = () => props.onlyBoard
    ? boards.slice(0, 1)
    : props.overflow
      ? [...boards, { id: "design", name: "产品与设计" }, { id: "science", name: "科学" }, { id: "work", name: "工作" }]
      : boards
  const height = () => Math.min(getCardDragMenuHeight(sampleBoards().length - 1), props.overflow ? 273 : Infinity)
  createEffect(container, (element) => {
    if (!element)
      return
    const update = () => setWidth(Math.min(CARD_DRAG_MENU_WIDTH, element.clientWidth))
    const observer = new ResizeObserver(update)
    observer.observe(element)
    update()
    return () => observer.disconnect()
  })
  return (
    <div ref={setContainer} class="relative w-full" style={{ height: `${height()}px` }}>
      <DynamicIsland expanded blockOutsideInteraction={false} wrapperClassName="absolute" top={0} largeWidth={width()} largeHeight={height()} initialAnimation={false}>
        {() => (
          <CardDragTargets
            boards={sampleBoards()}
            sourceBoardId="ai"
            destination={props.destination}
          />
        )}
      </DynamicIsland>
    </div>
  )
}

export function IslandCardDrag() {
  return (
    <Section title="Card drag destinations">
      <StateGrid>
        <State title="Dragging · destination Boards"><CardDragIslandSample /></State>
        <State title="Release to move"><CardDragIslandSample destination={{ kind: "board", boardId: "combined" }} /></State>
        <State title="Release to delete"><CardDragIslandSample destination={{ kind: "trash" }} /></State>
        <State title="Long menu · vertical scroll"><CardDragIslandSample overflow /></State>
        <State title="Only one Board · delete only"><CardDragIslandSample onlyBoard /></State>
      </StateGrid>
    </Section>
  )
}
