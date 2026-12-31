import type { ActionsClient } from "./actions/client.js"
import type { ActionInput as Input, ActionResult as Result, widgetClientActions } from "./actions/index.js"
import type { CallOptions, WidgetDataQuery as DefinitionQuery, WidgetDataResult, WidgetSnapshotResult } from "./client/types.js"
import { NewsNextClient as BaseClient } from "./client/index.js"
import { NewsNextError } from "./client/protocol.js"

import { streamMessages } from "./client/transports/message.js"

export { NewsNextError } from "./client/protocol.js"
export type { HelpQuery, MethodHelp, MethodSummary, CallOptions, ChangesPage, HistoryChange, CollectedPage, CollectedObservation, HistoryWindowQuery, CompareQuery, Comparison, Completeness, Dataset, DatasetPage, DatasetQuery, HistoryLatestQuery, HistorySearchItem, HistorySearchPage, HistorySearchQuery, HistoryTime, ItemIdentity, JsonObject, JsonValue, Observation, ObservationGetQuery, ObservationPage, ObservationQuery, ObservationResult, ObservationSummary, ObservedItem, WidgetDataResult, WidgetSnapshotResult } from "./client/types.js"
export { createFetch } from "./fetch.js"

export type ActionName = typeof widgetClientActions[number]["name"]
export type ActionInput<Name extends ActionName> = Input<Name>
export type ActionResult<Name extends ActionName> = Result<Name>
export type WidgetDataQuery = Omit<DefinitionQuery, "widgetId">

type Actions = ActionsClient<typeof widgetClientActions, CallOptions>

/** The host binds definition calls to this frame and filters Action discovery and execution. */
export class NewsNextClient {
  readonly history: Omit<BaseClient["history"], "export">
  readonly help: BaseClient["help"]
  readonly board: Actions["board"]
  readonly liveCard: Actions["liveCard"]
  readonly liveWidget: Actions["liveWidget"]
  readonly feed: Actions["feed"]
  readonly source: Actions["source"]
  readonly widget: Actions["widget"] & {
    readSnapshot: (query?: Omit<WidgetDataQuery, "trigger">, options?: CallOptions) => Promise<WidgetSnapshotResult>
    load: (query?: WidgetDataQuery, options?: CallOptions) => Promise<WidgetDataResult>
  }

  constructor(options: CallOptions = {}) {
    const client = new BaseClient(options, stream, "view")
    const { export: _export, ...history } = client.history
    this.history = history
    this.help = client.help
    this.board = client.board
    this.liveCard = client.liveCard
    this.liveWidget = client.liveWidget
    this.feed = client.feed
    this.source = client.source
    // The frame host supplies widgetId after the SDK serializes the request.
    const { list, readSnapshot, load } = client.widget
    this.widget = { list, readSnapshot, load } as NewsNextClient["widget"]
  }
}

export function createClient(options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options)
}

async function* stream(request: object, options: CallOptions): AsyncGenerator<unknown> {
  if (typeof window === "undefined" || window.parent === window) {
    throw new NewsNextError("WIDGET_HOST_MISSING", "The Widget SDK requires a NewsNext host iframe")
  }
  yield* streamMessages(request, options, (payload, receive, fail) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = ({ data }: MessageEvent<unknown>) => receive(data)
    port1.onmessageerror = () => fail(new NewsNextError("SDK_PROTOCOL_ERROR", "Invalid Widget SDK message"))
    window.parent.postMessage({ type: "newsnext.widget.sdk", version: 1, request: payload }, "*", [port2])
    return { send: message => port1.postMessage(message), close: () => {
      port1.close()
      port2.close()
    } }
  })
}
