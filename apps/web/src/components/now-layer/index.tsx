import type { BoardLayoutProps } from "@/components/board-view/layer-layout"
import { LayerViewport } from "@/components/board-view/layer-layout"
import { useI18n } from "@/hooks/use-i18n"
import { useNowLayerLiveCards } from "@/hooks/use-now-layer-live-cards"
import { actions } from "@/lib/actions"
import { LiveCardContainer } from "./live-card-container"

export function NowLayer(props: BoardLayoutProps) {
  const i18n = useI18n()
  const boardCards = useNowLayerLiveCards(() => props.boardId)
  return (
    <LayerViewport
      pending={boardCards.boardName === undefined}
      message={boardCards.cardIds.length === 0 && boardCards.boardName !== undefined ? i18n.t("emptyBoardDescription", { board: boardCards.boardName }) : undefined}
      editable={props.entered}
      onLayoutReady={props.onLayoutReady}
    >
      {viewport => (
        <LiveCardContainer
          viewport={viewport}
          cards={boardCards}
          active={props.active}
          onMoveCard={(cardId, beforeId) => actions.nowLayer.moveCard({ boardId: props.boardId, cardId, beforeId })}
        />
      )}
    </LayerViewport>
  )
}
