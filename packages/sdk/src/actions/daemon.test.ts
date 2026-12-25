import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { daemonActionContracts } from "./daemon.js"

const getStatus = daemonActionContracts.find(contract => contract.name === "daemon.getStatus")
if (!getStatus) throw new Error("daemon.getStatus contract is missing")

const getWidgets = daemonActionContracts.find(contract => contract.name === "daemon.getWidgets")
if (!getWidgets) throw new Error("daemon.getWidgets contract is missing")

function status(): Record<string, unknown> {
  return {
    ready: true,
    capabilities: [],
    state: "connected",
  }
}

const entry = {
  color: "slate",
  dataFiles: [],
  dataRevision: "rev",
  hasData: true,
  hasView: true,
  height: 2,
  id: "plain",
  minHeight: 1,
  minWidth: 1,
  params: {},
  title: "Plain",
  url: "http://127.0.0.1:43121/widgets/plain/index.html",
  viewRevision: "rev",
  width: 2,
}

describe("daemon.getStatus result", () => {
  it("rejects obsolete browser ownership and Workspace synchronization state", () => {
    for (const legacy of [
      { browserConnectionId: "browser-worker" },
      { offlineWorkers: [{ id: "offline", cardIds: ["card"] }] },
      { workspaceConflict: { revision: 1, local: {}, shared: {} } },
      { state: "workspaceConflict" },
      { state: "disabled" },
    ]) {
      expect(() => Value.Parse(getStatus.result, { ...status(), ...legacy })).toThrow()
    }
  })

  it("carries no Widget catalog", () => {
    expect(() => Value.Parse(getStatus.result, status())).not.toThrow()
    expect(() => Value.Parse(getStatus.result, { ...status(), widgets: [entry] })).toThrow()
  })
})

describe("daemon.getWidgets result", () => {
  it("accepts custom entries without a view and built-in entries with a preset", () => {
    expect(() => Value.Parse(getWidgets.result, [{ ...entry, hasData: false }])).not.toThrow()
    const { url: _url, ...builtin } = entry
    expect(() => Value.Parse(getWidgets.result, [{ ...builtin, view: { preset: "live-card", query: "feed" } }])).not.toThrow()
  })

  it("rejects catalog entries without the data flag and view revision", () => {
    const { hasData: _hasData, viewRevision: _viewRevision, ...stripped } = entry
    expect(() => Value.Parse(getWidgets.result, [stripped])).toThrow()
  })
})
