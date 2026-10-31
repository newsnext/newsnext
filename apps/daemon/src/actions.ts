import type { ActionDefinition } from "@newsnext/application/actions/action-definition"
import type { ApplicationActionContext } from "@newsnext/application/actions/application-actions"
import type { ActionContract } from "@newsnext/sdk/actions"
import type { Static, TSchema } from "typebox"
import type { AppService } from "./app-service.ts"
import { defineAction } from "@newsnext/application/actions/action-definition"
import { applicationActionDefinitions } from "@newsnext/application/actions/application-actions"
import { actionContracts } from "@newsnext/sdk/actions"
import { DAEMON_VERSION } from "./config.ts"
import { parseOpml } from "./opml.ts"

export function createDaemonActions(app: AppService, context: ApplicationActionContext) {
  const definitions = new Map<string, ActionDefinition<string, TSchema, TSchema, AbortSignal | undefined>>()
  for (const definition of applicationActionDefinitions) {
    definitions.set(definition.name, { ...definition, execute: input => definition.execute(input, context) })
  }
  function register<const Name extends string, const Params extends TSchema, const Result extends TSchema>(
    contract: ActionContract<Name, Params, Result>,
    handler: (params: Static<Params>, signal: AbortSignal | undefined) => Static<Result> | Promise<Static<Result>>,
  ) {
    if (definitions.has(contract.name)) throw new Error(`Duplicate Action '${contract.name}'`)
    definitions.set(contract.name, defineAction(contract, handler))
  }
  register(actionContracts["board.importOpml"], (input, signal) => {
    const { title, feeds } = parseOpml(input.xml)
    return app.action<"board.create">("board.create", {
      name: title,
      color: "orange",
      layer: "now",
      liveCards: feeds.map(feed => ({ feedId: "rss:feed", ...(feed.title ? { initialMetadata: { title: [feed.title] } } : {}), patch: { params: { url: feed.url } } })),
    }, signal)
  })
  register(actionContracts["developer.fetch"], (input, signal) => app.developerFetch(input, signal))
  register(actionContracts["developer.runFeed"], (input, signal) => app.runFeed(input, signal))
  register(actionContracts["liveCard.load"], ({ cardId }, signal) => app.hasFeed(app.card(cardId).feedId) ? app.loadCard(cardId, signal) : app.readCardSnapshot(cardId))
  register(actionContracts["liveCard.readSnapshot"], ({ cardId }) => app.readCardSnapshot(cardId))
  register(actionContracts["liveCard.readSummaries"], ({ cardIds }) => app.readCardSummaries(cardIds))
  register(actionContracts["feed.load"], (input, signal) => app.load(input.feedId, input.params, input.requestId, signal))
  register(actionContracts["feed.cancel"], ({ requestId }) => {
    app.cancelLoad(requestId)
    return {}
  })
  register(actionContracts["daemon.getStatus"], () => ({ ready: true, state: "connected" as const, capabilities: ["history", "collectionStatus", "insightData"], insightServerOrigin: "", daemonVersion: DAEMON_VERSION }))
  register(actionContracts["daemon.getInsights"], () => app.application.insights.entries)
  register(actionContracts["daemon.getLogs"], () => app.application.logs.list())
  register(actionContracts["daemon.setLogLevel"], ({ level }) => {
    app.application.logs.level = level
    return {}
  })
  return definitions
}
