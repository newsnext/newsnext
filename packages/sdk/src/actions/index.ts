import type { ActionParamsOf, ActionResultOf } from "./definition.js"
import { applicationActionContracts } from "./application.js"
import { daemonActionContracts } from "./daemon.js"
import { createActionCatalog } from "./definition.js"

export { BoardIdInput, CardIdInput, EmptyObject, LiveWidgetIdInput } from "./schema.js"

export const actionContracts = createActionCatalog([...applicationActionContracts, ...daemonActionContracts])

// The iframe client's types and the daemon's discovery and execution checks share this list.
export const widgetClientActions = [
  ...applicationActionContracts.filter(action => action.kind === "query"),
  actionContracts["widget.list"],
  actionContracts["liveCard.load"],
  actionContracts["liveCard.readSnapshot"],
  actionContracts["liveCard.readSummaries"],
]

export type ActionName = keyof typeof actionContracts
export type AllActionContract = typeof actionContracts[ActionName]
export type ActionInput<Name extends ActionName> = ActionParamsOf<typeof actionContracts[Name]>
export type ActionResult<Name extends ActionName> = ActionResultOf<typeof actionContracts[Name]>
