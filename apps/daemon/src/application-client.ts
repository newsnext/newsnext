import type { RadarSessionContext } from "@newsnext/application/radar/session"
import type { ClientEvent, ClientRequest } from "@newsnext/application/transport"
import type { Application } from "./application.ts"
import { actionContracts } from "@newsnext/sdk/actions"
import { sdkStream } from "./sdk.ts"

const WIDGET_SDK_METHODS = new Set(["history.query", "history.search", "liveWidgets.data", "liveWidgets.readSnapshot", "actions.list", "actions.execute"])
const QUERY_ACTIONS = new Set<string>(Object.values(actionContracts).filter(contract => contract.kind === "query").map(contract => contract.name))

export interface ClientContext {
  origin: string
  signal: AbortSignal
  radar?: RadarSessionContext
}

/** The application surface shared by browser HTTP and native desktop RPC. */
export class ApplicationClient {
  readonly application: Application
  constructor(application: Application) {
    this.application = application
  }

  async request(input: ClientRequest, context: ClientContext): Promise<unknown> {
    context.signal.throwIfAborted()
    if (input.type === "call") {
      const params = input.params && typeof input.params === "object" && !Array.isArray(input.params) ? input.params as Record<string, unknown> : {}
      if (context.radar && input.method === "app.updateWebAccess")
        throw new Error("Web access settings are unavailable in Radar")
      if (input.method === "app.radar") {
        if (!context.radar) throw new Error("Radar requires a discovery session")
        return "subscription" in context.radar
          ? this.application.app.rssRadar(context.radar.subscription)
          : this.application.app.radar(context.radar.browserId, context.radar)
      }
      if (typeof input.method !== "string" || !input.method.startsWith("app."))
        throw new Error("Method unavailable to application clients")
      let result = await this.application.app.call(input.method, params, context.signal)
      if (input.method === "app.action" && params.name === "daemon.getStatus")
        result = { ...result as Record<string, unknown>, insightServerOrigin: context.origin }
      if (input.method === "app.action" && params.name === "daemon.getInsights")
        result = this.application.insights.entries.map(entry => entry.url ? { ...entry, url: new URL(entry.url, context.origin).href } : entry)
      return result
    }
    if (input.type === "insight") {
      const request = input.input
      if (!WIDGET_SDK_METHODS.has(String(request.method)))
        throw new Error("Widget SDK method is not permitted")
      if (request.method === "actions.execute" && !QUERY_ACTIONS.has(String(request.name)))
        throw new Error("Widget SDK only permits query Actions")
      const frames = []
      for await (const frame of sdkStream(request, { call: (method, params, options) => this.application.call(method, params, { signal: options.signal }), signal: context.signal }))
        frames.push(frame)
      return frames
    }
    throw new Error("Unknown application request")
  }

  subscribe(listener: (event: ClientEvent) => void): () => void {
    const changed = (): void => listener({ name: "browser.changed", payload: {} })
    const selected = (): void => listener({ name: "browser.selectionChanged", payload: {} })
    this.application.browsers.on("selectionChanged", selected)
    this.application.app.on("event", listener)
    this.application.browsers.on("changed", changed)
    return () => {
      this.application.browsers.off("selectionChanged", selected)
      this.application.app.off("event", listener)
      this.application.browsers.off("changed", changed)
    }
  }
}
