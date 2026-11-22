import { createSignal } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { useNowLayerLiveCards } from "@/hooks/use-now-layer-live-cards"
import { actions } from "@/lib/actions"
import { LiveCardContainer } from "./live-card-container"

interface NowLayerProps {
  boardId: string
  class?: string
  viewReady: boolean
}
export function NowLayer(props: NowLayerProps) {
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
    <>
      {moveError() && <p role="alert" class="mb-3 text-sm text-destructive">{moveError()}</p>}
      {boardCards.cardIds.length === 0
        ? (
            boardCards.boardName !== undefined && (
              <div class="flex min-h-[50vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">
                {i18n.t("emptyBoardDescription", { board: boardCards.boardName })}
              </div>
            )
          )
        : (<LiveCardContainer cardIds={boardCards.cardIds} liveCardsByCardId={boardCards.liveCardsByCardId} viewReady={props.viewReady} sortable class={props.class} onMoveCard={moveCard} />)}
    </>
  )
}
