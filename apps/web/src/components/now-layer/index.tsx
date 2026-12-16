import { createSignal } from "solid-js"
import { LiveCardActivityContext } from "@/components/live-card/live-card-activity-context"
import { useI18n } from "@/hooks/use-i18n"
import { useNowLayerLiveCards } from "@/hooks/use-now-layer-live-cards"
import { actions } from "@/lib/actions"
import { LiveCardContainer } from "./live-card-container"

interface NowLayerProps {
  boardId: string
  active: boolean
  viewReady: boolean
}
export function NowLayer(props: NowLayerProps) {
  const viewportRef = { current: null as HTMLDivElement | null }
  const i18n = useI18n()
  const boardCards = useNowLayerLiveCards(() => props.boardId)
  const [moveError, setMoveError] = createSignal("")
  const moveCard = async (cardId: string, beforeId: string | null) => {
    setMoveError("")
    try {
      await actions.nowLayer.moveCard({ boardId: props.boardId, cardId, beforeId })
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <div
      ref={(node) => {
        viewportRef.current = node
      }}
      data-now-viewport={props.active ? "" : undefined}
      class="scrollbar-hidden max-sm:-mx-2 xs:max-sm:-mx-6 max-sm:-my-4 max-sm:py-4 max-sm:overflow-x-auto max-sm:overscroll-x-contain max-sm:snap-x max-sm:snap-mandatory"
    >
      {moveError() && <p role="alert" class="mb-3 text-sm text-destructive">{moveError()}</p>}
      {boardCards.cardIds.length === 0
        ? (
            boardCards.boardName !== undefined && (
              <div class="flex min-h-[50vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">
                {i18n.t("emptyBoardDescription", { board: boardCards.boardName })}
              </div>
            )
          )
        : (
            <LiveCardActivityContext value={() => props.active}>
              <LiveCardContainer viewportRef={viewportRef} cardIds={boardCards.cardIds} liveCardsByCardId={boardCards.liveCardsByCardId} viewReady={props.viewReady} onMoveCard={moveCard} />
            </LiveCardActivityContext>
          )}
    </div>
  )
}
