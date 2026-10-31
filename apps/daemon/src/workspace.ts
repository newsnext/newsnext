import type { ApplicationState } from "@newsnext/application/transport"
import type { Config } from "./config.ts"
import { EventEmitter } from "node:events"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { assertApplicationDataIntegrity, createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings, normalizePersistedSettings, PERSISTED_SETTINGS_VERSION } from "@newsnext/application/settings/persisted-settings"
import { AppError } from "./errors.ts"
import { object, parse, shape, uint } from "./validation.ts"

interface StoredWorkspace extends ApplicationState {
  secrets: Record<string, Record<string, string>>
}

const storedWorkspaceSchema = shape({
  data: object,
  settings: shape({ version: { const: PERSISTED_SETTINGS_VERSION } }, ["version"], true),
  revision: uint,
  secrets: { type: "object", additionalProperties: { type: "object", additionalProperties: { type: "string" } } },
}, ["data", "settings", "revision", "secrets"])

/** Own the single application model and persist accepted mutations before publication. */
export class WorkspaceStore extends EventEmitter {
  private state!: StoredWorkspace
  private queue: Promise<unknown> = Promise.resolve()
  private config: Config
  constructor(config: Config) {
    super()
    this.config = config
  }

  get data() {
    return this.state.data
  }

  get secrets() {
    return this.state.secrets
  }

  async start(): Promise<void> {
    try {
      this.state = parse<StoredWorkspace>("Stored Workspace", storedWorkspaceSchema, JSON.parse(await readFile(join(this.config.root, "workspace.json"), "utf8")))
      this.state.settings = normalizePersistedSettings(this.state.settings)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      this.state = { data: createInitialApplicationData(), settings: createDefaultPersistedSettings(), revision: 0, secrets: {} }
    }
    assertApplicationDataIntegrity(this.state.data)
    await this.persist(this.state)
    this.emit("changed")
  }

  snapshot(): ApplicationState {
    return { revision: this.state.revision, data: this.state.data, settings: this.state.settings }
  }

  async read(): Promise<ApplicationState> {
    await this.queue
    return this.snapshot()
  }

  mutate<T>(operation: (state: StoredWorkspace) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.config.readonly) throw new Error("Workspace is read-only")
      const state = structuredClone(this.state)
      const result = await operation(state)
      try {
        assertApplicationDataIntegrity(state.data)
      } catch (error) {
        throw new AppError("WORKSPACE_INVALID_DATA", error instanceof Error ? error.message : "Invalid Workspace")
      }
      state.revision++
      await this.persist(state)
      this.state = state
      this.emit("changed")
      return structuredClone(result)
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  async close(): Promise<void> {
    await this.queue
  }

  private async persist(state: StoredWorkspace): Promise<void> {
    if (this.config.readonly) return
    const path = join(this.config.root, "workspace.json")
    await mkdir(this.config.root, { recursive: true })
    await writeFile(`${path}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 })
    await rename(`${path}.tmp`, path)
  }
}
