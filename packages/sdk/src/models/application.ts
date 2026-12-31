import type { Board, LiveWidget, WidgetPatch } from "./board.js"
import type { LiveCard, LiveCardDefaults, LiveCardPatch } from "./live-card.js"

export const APPLICATION_DATA_VERSION = 15 as const

export interface StoredBoard extends Omit<Board, "id" | "nowLayer" | "nextLayer"> {
  nowLayer: { liveCards: string[] }
  nextLayer: { liveWidgets: string[] }
}

export interface StoredLiveCard extends Omit<LiveCard, "id" | "boardId" | "defaultMetadata" | "params" | "metadata"> {
  metadata?: LiveCardDefaults
  patch: LiveCardPatch
}

export interface StoredLiveWidget extends Omit<LiveWidget, "id" | "boardId" | "params" | "metadata"> {
  patch?: WidgetPatch
}

/** Workspace snapshot published with state events. */
export interface ApplicationData {
  version: typeof APPLICATION_DATA_VERSION
  boardOrder: string[]
  boards: Record<string, StoredBoard>
  liveCards: Record<string, StoredLiveCard>
  liveWidgets: Record<string, StoredLiveWidget>
}

export type BoardDeleteInput =
  | { boardId: string, deleteContents: true, targetBoardId?: never }
  | { boardId: string, deleteContents?: never, targetBoardId: string }
