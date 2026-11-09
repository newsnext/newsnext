import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, scopedIpcName } from "./ipc-client.ts"
import { defaultConfigRoot } from "./server-config.ts"

export function developmentEndpoint(): string {
  const root = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(false))
  const database = resolve(process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(root, "data", "newsnext.history.db"))
  return process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, root, false))
}

export { rpcCall } from "./ipc-client.ts"
