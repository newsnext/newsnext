import type { JSX } from "@solidjs/web"
import { createMemo } from "solid-js"
import { CardBoardSelect } from "@/components/card-shell/settings/board-select"
import { DeleteCardButton } from "@/components/card-shell/settings/delete-card-button"
import { useI18n } from "@/hooks/use-i18n"
import { boards as storeBoards, deleteLiveCard as storeDeleteLiveCard, moveLiveCard as storeMoveLiveCard } from "@/store/board"

export function LiveCardBoardSelect(props: {
  id: string
}): JSX.Element {
  const boards = storeBoards
  const moveLiveCard = storeMoveLiveCard
  const boardId = createMemo(() => boards().find(board => board.nowLayer.liveCards.some(card => card.cardId === props.id))?.id)
  return (
    <CardBoardSelect
      inHeader
      boardId={boardId()}
      onMove={async (boardId) => {
        await moveLiveCard({ boardId, cardId: props.id })
      }}
    />
  )
}
export function DeleteLiveCardButton(props: {
  id: string
}): JSX.Element {
  const i18n = useI18n()
  const deleteLocal = storeDeleteLiveCard
  return (
    <DeleteCardButton
      onDelete={async () => {
        await deleteLocal(props.id)
      }}
      label={i18n.t("deleteLiveCard")}
      pendingLabel={i18n.t("deletingLiveCard")}
      errorMessage={i18n.t("deleteLiveCardFailed")}
    />
  )
}
