import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"

export interface Config { root: string, database: string, sources: string, insights: string, plugins: string, actions: string, logs: string, endpoint: string, production?: boolean, readonly: boolean, create: boolean }
export function defaultConfigRoot(production = false): string {
  return join(homedir(), ".config", appEnvironment(production).configDirectory)
}
export function configFor(database: string, endpoint: string, options: { root?: string, production?: boolean, readonly?: boolean, create?: boolean } = {}): Config {
  const root = resolve(options.root ?? dirname(database))
  const directory = (name: string) => resolve(process.env[`NEWSNEXT_${name.toUpperCase()}_PATH`] ?? join(root, name))
  return { root, database: resolve(database), sources: directory("sources"), insights: directory("insights"), plugins: directory("plugins"), actions: directory("actions"), logs: resolve(process.env.NEWSNEXT_LOG_DIR ?? join(root, "logs")), endpoint, production: options.production ?? false, readonly: options.readonly ?? false, create: options.create ?? false }
}
