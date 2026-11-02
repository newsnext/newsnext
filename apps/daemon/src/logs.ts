import type { LogEntry, LogLevel } from "@newsnext/sdk/models"
import { EventEmitter } from "node:events"
import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"

export class Logs extends EventEmitter {
  private entries: LogEntry[] = []
  private sequence = 0
  level: "off" | LogLevel = "info"
  private writes: Promise<unknown> = Promise.resolve()
  readonly directory: string
  constructor(directory: string) {
    super()
    this.directory = directory
  }

  list(limit = 500) {
    return this.entries.slice(Math.max(0, this.entries.length - limit))
  }

  write(level: LogLevel, target: string, message: string) {
    const levels = { trace: 0, debug: 1, info: 2, warn: 3, error: 4 }
    if (this.level === "off" || levels[level] < levels[this.level]) return
    const entry: LogEntry = { id: ++this.sequence, timestamp: new Date().toISOString(), level, target, message }
    this.entries.push(entry)
    if (this.entries.length > 500) this.entries.shift()
    this.emit("entries", [entry])
    this.writes = this.writes.then(async () => {
      await mkdir(this.directory, { recursive: true })
      await appendFile(join(this.directory, "newsnext.log"), `${JSON.stringify(entry)}\n`)
    }).catch(() => {})
  }

  async close() {
    await this.writes
    this.removeAllListeners()
  }
}
