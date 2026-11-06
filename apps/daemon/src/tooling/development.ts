import { join, resolve } from "node:path"
import process from "node:process"
import { defaultConfigRoot } from "./config.ts"
import { endpointPath, scopedIpcName } from "./ipc.ts"

export function developmentEndpoint(): string {
  const root = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(false))
  const database = resolve(process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(root, "newsnext.history.db"))
  return process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, root, false))
}

export { rpcCall } from "./ipc.ts"
export { isLocalWebRequest } from "./web-access.ts"
