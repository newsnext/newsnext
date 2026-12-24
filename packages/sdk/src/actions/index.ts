import type { Static } from "typebox"
import { applicationActionContracts } from "./application.js"
import { daemonActionContracts } from "./daemon.js"
import { createActionCatalog } from "./definition.js"

export type { ActionContract, ActionDescriptor, ActionKind, ActionParamsOf, ActionResultOf } from "./definition.js"

export const actionContracts = createActionCatalog([...applicationActionContracts, ...daemonActionContracts])

// The iframe client's types and the daemon's discovery and execution checks share this list.
export const widgetQueryActions = [
  ...applicationActionContracts,
  actionContracts["daemon.getStatus"],
  actionContracts["daemon.getWidgets"],
  actionContracts["liveCard.load"],
  actionContracts["liveCard.readSnapshot"],
  actionContracts["liveCard.readSummaries"],
].filter(action => action.kind === "query")

export type AllActionName = keyof typeof actionContracts
export type AllActionContract = typeof actionContracts[AllActionName]
export type ActionName = AllActionName
export type ActionInput<Name extends AllActionName> = Static<typeof actionContracts[Name]["params"]>
export type ActionResult<Name extends AllActionName> = Static<typeof actionContracts[Name]["result"]>
