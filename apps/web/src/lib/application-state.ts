import type { ApplicationSettingsUpdate, ApplicationState } from "@newsnext/application/transport"
import { createEmptyApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { replaceEqualDeep } from "@tanstack/solid-query"

/** Read-only, revisioned daemon state shared by the Web UI. */
export class ApplicationStateStore {
  private reading?: Promise<void>
  private listeners = new Set<() => void>()
  snapshot: ApplicationState = { revision: -1, data: createEmptyApplicationData(), settings: createDefaultPersistedSettings() }
  private transport: { read: () => Promise<ApplicationState> }
  constructor(transport: { read: () => Promise<ApplicationState> }) {
    this.transport = transport
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  receive(state: ApplicationState): void {
    if (state.revision < this.snapshot.revision)
      return
    const next = replaceEqualDeep(this.snapshot, state)
    if (next === this.snapshot)
      return
    this.snapshot = next
    for (const listener of this.listeners)
      listener()
  }

  receiveSettings(update: ApplicationSettingsUpdate): boolean {
    const current = this.snapshot
    if (update.revision <= current.revision)
      return true
    if (current.revision < 0 || update.revision !== current.revision + 1)
      return false
    this.receive({ ...current, ...update })
    return true
  }

  refresh(): Promise<void> {
    this.reading ??= this.transport.read().then(state => this.receive(state)).finally(() => {
      this.reading = undefined
    })
    return this.reading
  }

  refreshAfterPendingRead(): Promise<void> {
    // An in-flight read may predate the update that revealed the revision gap.
    return this.reading ? this.reading.catch(() => undefined).then(() => this.refresh()) : this.refresh()
  }
}
