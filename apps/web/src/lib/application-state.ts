import type { SettingsPatch } from "@newsnext/application/settings/settings-patch"
import type { ApplicationState } from "@newsnext/application/transport"
import { createEmptyApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { applySettingsPatch } from "@newsnext/application/settings/settings-patch"
import { replaceEqualDeep } from "@tanstack/solid-query"

interface StateTransport {
  read: () => Promise<ApplicationState>
  patch: (patch: SettingsPatch) => Promise<ApplicationState>
}
/** One authoritative state with ordered, optimistic settings edits layered over it. */
export class ApplicationStateStore {
  private authoritative: ApplicationState = { revision: -1, data: createEmptyApplicationData(), settings: createDefaultPersistedSettings() }
  private pending: SettingsPatch[] = []
  private reading?: Promise<void>
  private writing: Promise<unknown> = Promise.resolve()
  private listeners = new Set<() => void>()
  snapshot = this.authoritative
  private transport: StateTransport
  constructor(transport: StateTransport) {
    this.transport = transport
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  receive(state: ApplicationState): void {
    if (state.revision < this.authoritative.revision)
      return
    this.authoritative = state
    this.publish()
  }

  refresh(): Promise<void> {
    this.reading ??= this.transport.read().then(state => this.receive(state)).finally(() => {
      this.reading = undefined
    })
    return this.reading
  }

  refreshAfterReconnect(): Promise<void> {
    // A read begun before SSE connected can miss changes in that connection gap.
    return this.reading ? this.reading.catch(() => undefined).then(() => this.refresh()) : this.refresh()
  }

  patchSettings(patch: SettingsPatch): Promise<void> {
    if (!Object.keys(patch).length)
      return Promise.resolve()
    applySettingsPatch(this.snapshot.settings, patch)
    this.pending.push(patch)
    this.publish()
    const task = this.writing.then(async () => {
      try {
        const state = await this.transport.patch(patch)
        if (state.revision >= this.authoritative.revision)
          this.authoritative = state
      } finally {
        this.pending.splice(this.pending.indexOf(patch), 1)
        this.publish()
      }
    })
    this.writing = task.catch(() => undefined)
    return task
  }

  private publish(): void {
    const settings = this.pending.reduce(applySettingsPatch, this.authoritative.settings)
    const next = replaceEqualDeep(this.snapshot, { ...this.authoritative, settings })
    if (next === this.snapshot)
      return
    this.snapshot = next
    for (const listener of this.listeners)
      listener()
  }
}
