import type { ApplicationData } from "@newsnext/application/application/index"
import type { Workspace as NativeWorkspace } from "@newsnext/sdk/native-protocol"
import { APPLICATION_DATA_VERSION } from "@newsnext/application/application/index"
import { normalizeApplicationData } from "@newsnext/application/settings/persisted-data"

type NativeWorkspaceData = Pick<NativeWorkspace, "boardOrder" | "boards" | "liveCards" | "liveWidgets">

export function toNativeWorkspaceData(data: ApplicationData): NativeWorkspaceData {
  return {
    boardOrder: data.boardOrder,
    boards: Object.fromEntries(Object.entries(data.boards).map(([boardId, board]) => [boardId, { ...board, id: boardId }])),
    liveCards: Object.fromEntries(Object.entries(data.liveCards).map(([cardId, card]) => [cardId, { ...card, cardId }])),
    liveWidgets: Object.fromEntries(Object.entries(data.liveWidgets).map(([liveWidgetId, widget]) => [liveWidgetId, { ...widget, liveWidgetId }])),
  }
}

export function fromNativeWorkspaceData(data: NativeWorkspaceData): ApplicationData {
  return normalizeApplicationData({
    version: APPLICATION_DATA_VERSION,
    boardOrder: data.boardOrder,
    boards: data.boards,
    liveCards: data.liveCards,
    liveWidgets: data.liveWidgets,
  })
}
