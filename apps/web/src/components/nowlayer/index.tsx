import { useI18n } from "@/hooks/use-i18n"
import { useNowLayerLiveCards } from "@/hooks/use-now-layer-live-cards"
import { setNowLayerManualOrder as storeSetNowLayerManualOrder } from "@/store/board"
import { LiveCardContainer } from "./live-card-container"

interface NowLayerProps {
  boardId: string
  class?: string
  viewReady: boolean
}
export function NowLayer(props: NowLayerProps) {
  const i18n = useI18n()
  const setManualOrder = storeSetNowLayerManualOrder
  const boardCards = useNowLayerLiveCards(() => props.boardId)
  const handleCardIdsChange = (newCardIds: string[]) => {
    void setManualOrder({ boardId: props.boardId, liveCards: newCardIds }).catch((error) => {
      console.error("Failed to save manual LiveCard order", error)
    })
  }
  return (
    <>
      {boardCards.cardIds.length === 0
        ? (
            <div class="flex min-h-[50vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {i18n.t("emptyBoardDescription", { board: boardCards.currentBoard.name })}
            </div>
          )
        : (<LiveCardContainer cardIds={boardCards.cardIds} liveCardsByCardId={boardCards.liveCardsByCardId} viewReady={props.viewReady} sortable class={props.class} onCardIdsChange={handleCardIdsChange} />)}
    </>
  )
}
