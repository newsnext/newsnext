import type { TUnsafe } from "typebox"
import * as Type from "typebox"
import { strictObject } from "../schemas/common.js"

export const EmptyObject = strictObject({})
export const Identifier = Type.String({ minLength: 1 })
export const RecordValue = Type.Record(Type.String(), Type.Unknown())

// Described identifiers for Action inputs. Validation is identical to
// Identifier; the description flows into the generated reference (like
// ego-browser's per-option docs) and into actions.list() schemas.
function describedId(description: string) {
  return Type.String({ minLength: 1, description })
}

export const BoardIdParam = describedId("Board identifier. Board names are not unique: resolve with board.list first.")
export const TargetBoardIdParam = describedId("Destination Board identifier.")
export const CardIdParam = describedId("LiveCard identifier.")
export const LiveWidgetIdParam = describedId("LiveWidget instance identifier, not the Widget definition ID.")
export const WidgetIdParam = describedId("Widget definition ID (the folder name under widgets/). Use liveWidgetId for an instance.")
export const SourceIdParam = describedId("Source platform ID (e.g. \"x\"); use source.list to discover its Feeds.")
export const FeedIdParam = describedId("Qualified Feed ID (e.g. \"x:list\").")

export const BoardIdInput = strictObject({ boardId: BoardIdParam })
export const CardIdInput = strictObject({ cardId: CardIdParam })
export const LiveWidgetIdInput = strictObject({ liveWidgetId: LiveWidgetIdParam })

export function stringEnum<const Values extends readonly string[]>(values: Values): TUnsafe<Values[number]> {
  return Type.Unsafe<Values[number]>({ type: "string", enum: values })
}
