import type { ActionParamsOf, ActionResultOf } from "./definition.js"
import { applicationActionContracts } from "./application.js"
import { daemonActionContracts } from "./daemon.js"
import { createActionCatalog } from "./definition.js"

export { BoardIdInput, CardIdInput, EmptyObject, LiveWidgetIdInput } from "./schema.js"

export const actionContracts = createActionCatalog([...applicationActionContracts, ...daemonActionContracts])

// Widget callbacks and frames share reads. Only the frame can load its own
// Widget, and only the backend may execute a standalone Feed.
export const widgetClientActions = [
  ...applicationActionContracts.filter(action => action.kind === "query"),
  actionContracts["widget.list"],
  actionContracts["liveCard.load"],
  actionContracts["liveCard.readSnapshot"],
  actionContracts["liveCard.readSummaries"],
]

export const widgetLoaderActions = [...widgetClientActions, actionContracts["feed.load"]]
export const widgetViewActions = [...widgetClientActions, actionContracts["widget.load"], actionContracts["widget.readSnapshot"]]

export type ActionName = keyof typeof actionContracts
export type AllActionContract = typeof actionContracts[ActionName]
export type ActionInput<Name extends ActionName> = ActionParamsOf<typeof actionContracts[Name]>
export type ActionResult<Name extends ActionName> = ActionResultOf<typeof actionContracts[Name]>
