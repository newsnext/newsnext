import { describe, expect, it } from "vitest"
import { getWorkerRecovery } from "./worker-recovery"

const workers = [{ id: "chrome", browser: "Chrome" }, { id: "firefox", browser: "Firefox" }]

describe("browser takeover recovery", () => {
  it("directs desktop WebViews to a browser even when extension Workers are connected", () => {
    expect(getWorkerRecovery(true, "missing", { workers })).toEqual({ kind: "external-browser" })
  })

  it("offers connected extension sessions without substituting a Worker automatically", () => {
    expect(getWorkerRecovery(false, "daemon", { workers })).toEqual({ kind: "browser", workers })
    expect(getWorkerRecovery(false, "missing", { workers: [] })).toEqual({ kind: "browser", workers: [] })
  })

  it("restricts a popup to its issuing browser and retries a recovered binding", () => {
    expect(getWorkerRecovery(false, "missing", { workers, workerId: "firefox" })).toEqual({ kind: "browser", workers: [workers[1]] })
    expect(getWorkerRecovery(false, "chrome", { workers })).toEqual({ kind: "retry" })
  })
})
