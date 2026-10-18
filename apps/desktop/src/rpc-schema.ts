import type { ClientEvent, ClientRequest, ClientResponse } from "@newsnext/application/transport"

export interface DesktopRPC {
  bun: {
    requests: {
      connect: { params: { id: string }, response: { id: string, backend: string, token: string } }
      request: { params: { id: string, input: ClientRequest }, response: { id: string, response: ClientResponse } }
      rendered: { params: { id: string, error?: string }, response: void }
    }
    messages: {
      cancel: { id: string }
      openExternal: { url: string }
    }
  }
  webview: {
    requests: Record<never, never>
    messages: { event: ClientEvent }
  }
}
