import type { CardMetadata } from "./card.js"
import type { Color } from "./color.js"
import type { LiveCard } from "./live-card.js"

export type BoardLayer = "now" | "next"

/** Selection rule stored by a liveCards parameter. */
export type LiveCardsSelection =
  | { type: "board" }
  | { type: "cards", cardIds: string[] }

// Widget sizes use half-LiveCard units; two units is the smallest placeable width.
// Placement order is the array order of the Board's Next Layer Widgets.
export const MIN_WIDGET_WIDTH = 2

/** Grid span in half-LiveCard grid units. */
export interface LiveWidgetLayout {
  height: number
  width: number
}

// Sparse install size. Placements prepend before the Board's existing
// Widgets; position is the array order, not coordinates.
export interface LiveWidgetInstallSize {
  height?: number
  width?: number
}

export interface WidgetMetadata extends CardMetadata {
  icon?: string
  presentation?: "auto" | "list" | "ranking"
}

export interface WidgetPatch {
  /** Display overrides; `null` resets the section, `{}` is an empty merge. Metadata never affects data identity. */
  metadata?: WidgetMetadata
  /** Sparse data-param overrides. Set an individual field or the whole section to null to restore defaults. */
  params?: Record<string, unknown>
}

/** Configured carrier and view of a Widget. `widgetId` names the definition; edits target `liveWidgetId` only. */
export interface LiveWidget {
  /** Saved browser connection for extension requests. Omit to follow the default. */
  browserConnectionId?: string
  liveWidgetId: string
  patch?: WidgetPatch
  createdAt: number
  layout: LiveWidgetLayout
  widgetId: string
}

/** Board-wide background collection. Omitted configuration enables collection every ten minutes. */
export interface BoardAutoCollection {
  enabled: boolean
  /** Collection interval in milliseconds, from one minute to one day. */
  intervalMs: number
}

export interface Board {
  autoCollection?: BoardAutoCollection
  color: Color
  createdAt: number
  layer: BoardLayer
  id: string
  name: string
  nowLayer: {
    liveCards: LiveCard[]
  }
  nextLayer: {
    liveWidgets: LiveWidget[]
  }
}
