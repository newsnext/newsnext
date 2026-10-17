import Value from "typebox/value"
import { describe, expect, it } from "vitest"
import { daemonActionContracts } from "./daemon.js"

const getStatus = daemonActionContracts.find(contract => contract.name === "daemon.getStatus")
if (!getStatus) throw new Error("daemon.getStatus contract is missing")

const getInsights = daemonActionContracts.find(contract => contract.name === "daemon.getInsights")
if (!getInsights) throw new Error("daemon.getInsights contract is missing")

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
  height: 2,
  id: "plain",
  minHeight: 1,
  minWidth: 1,
  params: {},
  refreshIntervalMs: 300_000,
  title: "Plain",
  url: "http://127.0.0.1:43121/insights/plain/index.html",
  viewRevision: "rev",
  width: 2,
}

describe("daemon.getStatus result", () => {
  it("rejects obsolete browser ownership and Workspace synchronization state", () => {
    for (const legacy of [
      { workerId: "browser-worker" },
      { offlineWorkers: [{ id: "offline", cardIds: ["card"] }] },
      { workspaceConflict: { revision: 1, local: {}, shared: {} } },
      { state: "workspaceConflict" },
      { state: "disabled" },
    ]) {
      expect(() => Value.Parse(getStatus.result, { ...status(), ...legacy })).toThrow()
    }
  })

  it("carries no Insight catalog", () => {
    expect(() => Value.Parse(getStatus.result, status())).not.toThrow()
    expect(() => Value.Parse(getStatus.result, { ...status(), widgets: [entry] })).toThrow()
  })
})

describe("daemon.getInsights result", () => {
  it("accepts custom entries without a view and built-in entries with a preset", () => {
    expect(() => Value.Parse(getInsights.result, [{ ...entry, hasData: false }])).not.toThrow()
    const { url: _url, ...builtin } = entry
    expect(() => Value.Parse(getInsights.result, [{ ...builtin, view: { preset: "live-card", query: "feed" } }])).not.toThrow()
  })

  it("rejects catalog entries without the data flag and view revision", () => {
    const { hasData: _hasData, viewRevision: _viewRevision, ...stripped } = entry
    expect(() => Value.Parse(getInsights.result, [stripped])).toThrow()
  })
})
