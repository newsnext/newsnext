import type { SourcePatch, SourcePresentationMetadata, SourceProvider } from "./source.js"

export interface LiveCard {
  cardId: string
  workerId: string
  /** Retained history identity when a different browser takes over execution. */
  historyWorkerId?: string
  sourceId: string
  /** Immutable provider presentation captured when the LiveCard is created. */
  provider: SourceProvider
  /** Automatic defaults generated when this LiveCard is created. Loader metadata may replace them. */
  initialMetadata?: LiveCardMetadata
  patch: LiveCardPatch
  createdAt: number
}

export type LiveCardMetadata = SourcePresentationMetadata

export type LiveCardPatch = SourcePatch<
  Record<string, unknown>,
  LiveCardMetadata
>
