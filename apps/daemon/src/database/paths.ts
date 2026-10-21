import { basename, dirname, join } from "node:path"

export function cachePath(historyPath: string): string {
  return join(dirname(historyPath), basename(historyPath) === "newsnext.history.db" ? "newsnext.cache.db" : `${basename(historyPath).replace(/\.[^.]*$/, "")}.cache.db`)
}
