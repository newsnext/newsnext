export type ClientRequest
  = | { type: "call", method: string, params?: unknown }
    | { type: "insight", input: Record<string, unknown> }

export interface ClientEvent {
  name: string
  payload: unknown
}
