import type { ApplicationState } from "@newsnext/application/transport"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { actionContracts } from "@newsnext/sdk/actions"
import { expect, it } from "vitest"
import { configFor } from "../src/config.ts"
import { WorkspaceStore } from "../src/workspace.ts"
import { fixture } from "./helpers.ts"

it("persists independent settings patches and publishes the same revisioned state", async () => {
  await fixture(async ({ daemon, root }) => {
    const app = daemon.application.app
    const published: ApplicationState[] = []
    app.on("event", (event) => {
      if (event.name === "state") published.push(event.payload)
    })
    await Promise.all([
      app.call("app.patchSettings", { patch: { appearance: { themeMode: "dark" } } }),
      app.call("app.patchSettings", { patch: { shortcuts: { search: null } } }),
    ])
    const current = await app.call("app.state", {}) as ApplicationState
    const stored = JSON.parse(await readFile(join(root, "workspace.json"), "utf8")) as ApplicationState
    expect(current).toMatchObject({ revision: 2, settings: { appearance: { themeMode: "dark" }, shortcuts: { search: null } } })
    expect(stored).toMatchObject(current)
    expect(published.map(state => state.revision)).toEqual([1, 2])
    await expect(app.call("app.patchSettings", { patch: { general: { defaultBoardId: "missing" } } })).rejects.toThrow("Default Board")
    await expect(app.call("app.patchSettings", { patch: { appearance: { themeMode: "invalid" } } })).rejects.toThrow("Invalid settings patch")
    expect(await app.call("app.state", {})).toEqual(current)
    expect(JSON.parse(await readFile(join(root, "workspace.json"), "utf8"))).toEqual(stored)
    expect(app.actionDescriptors().map(action => action.name).sort()).toEqual(Object.keys(actionContracts).sort())
  })
})

it("rejects settings writes on a read-only daemon without changing its state", async () => {
  await fixture(async ({ daemon }) => {
    const before = daemon.application.app.snapshot()
    await expect(daemon.application.app.call("app.patchSettings", { patch: { appearance: { themeMode: "dark" } } })).rejects.toThrow("read-only")
    expect(daemon.application.app.snapshot()).toEqual(before)
  }, { readonly: true })
})

it.each(["data", "settings", "revision", "secrets"])("rejects an incomplete stored Workspace without rewriting it: %s", async (field) => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-workspace-"))
  try {
    const state: Record<string, unknown> = { data: createInitialApplicationData(), settings: createDefaultPersistedSettings(), revision: 0, secrets: {} }
    delete state[field]
    const serialized = JSON.stringify(state)
    const path = join(root, "workspace.json")
    await writeFile(path, serialized)
    const store = new WorkspaceStore(configFor(join(root, "history.db"), "unused", { root }))
    await expect(store.start()).rejects.toThrow("Stored Workspace")
    expect(await readFile(path, "utf8")).toBe(serialized)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
