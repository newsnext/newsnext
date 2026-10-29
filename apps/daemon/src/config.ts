import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import packageJson from "../package.json" with { type: "json" }

export interface Config { root: string, database: string, sources: string, insights: string, plugins: string, actions: string, logs: string, endpoint: string, production?: boolean, readonly: boolean, create: boolean }
export function defaultConfigRoot(production = false): string {
  return join(homedir(), ".config", appEnvironment(production).configDirectory)
}
export function configFor(database: string, endpoint: string, options: { root?: string, production?: boolean, readonly?: boolean, create?: boolean } = {}): Config {
  const root = resolve(options.root ?? dirname(database))
  const directory = (name: string) => resolve(process.env[`NEWSNEXT_${name.toUpperCase()}_PATH`] ?? join(root, name))
  return { root, database: resolve(database), sources: directory("sources"), insights: directory("insights"), plugins: directory("plugins"), actions: directory("actions"), logs: resolve(process.env.NEWSNEXT_LOG_DIR ?? join(root, "logs")), endpoint, production: options.production ?? false, readonly: options.readonly ?? false, create: options.create ?? false }
}
const feedRuntime = import.meta.url.endsWith(".ts")
export const sdkModulePath = fileURLToPath(feedRuntime ? new URL("./newsnext-sdk.ts", import.meta.url) : new URL("./newsnext-sdk.js", import.meta.url))
export const feedModulePath = fileURLToPath(feedRuntime ? new URL("./source/local/runtime.ts", import.meta.url) : new URL("./newsnext-feed-runtime.js", import.meta.url))
const localAssetRoot = new URL(import.meta.url.endsWith(".ts") ? "../assets/" : "./assets/", import.meta.url)
export const localAssetPath = (name: string) => fileURLToPath(new URL(name, localAssetRoot))
export { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
export const DAEMON_VERSION = packageJson.version
export function bundledProduction(entrypoint: string): boolean {
  if (!entrypoint.endsWith("/Resources/app/daemon/cli.js")) return false
  const build = JSON.parse(readFileSync(resolve(dirname(entrypoint), "../../build.json"), "utf8")) as { buildEnvironment: string }
  return build.buildEnvironment !== "dev"
}
export const CAPABILITIES = ["actions", "history", "historySearch", "rankingHistory", "collectionStatus", "collectionStatusPush", "logsPush", "insightServer", "insightData", "localSources"]
