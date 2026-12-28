import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { daemonActionContracts } from "./daemon.js"

const getWidgets = daemonActionContracts.find(contract => contract.name === "daemon.getWidgets")
if (!getWidgets) throw new Error("daemon.getWidgets contract is missing")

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
  url: "/widgets/plain/index.html",
  viewRevision: "rev",
  width: 2,
}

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
