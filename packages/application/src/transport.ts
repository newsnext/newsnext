export type ClientRequest
  = | { type: "call", method: string, params?: unknown }
    | { type: "insight", input: Record<string, unknown> }

export interface ClientEvent {
  name: string
  payload: unknown
}

export type ClientResponse
  = | { result: unknown }
    | { error: { message: string, code: string, loginUrl?: string } }

export interface ClientTransport {
  request: (input: ClientRequest, signal?: AbortSignal) => Promise<unknown>
  subscribe: (listener: (event: ClientEvent) => void) => () => void
}

export interface DesktopConnection {
  backend: string
  token: string
  transport: ClientTransport
  rendered: (error?: string) => Promise<void>
}
