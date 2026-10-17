// Callback and response transport between daemon Source execution and local module Workers.
export { bindLocalProvider, serializeLocalProvider } from "./provider"
export type { LocalFunctionReference } from "./provider"
export { decodeSourceResponse, encodeSourceResponse } from "./response"
export type { SourceResponseTransport } from "./response"
