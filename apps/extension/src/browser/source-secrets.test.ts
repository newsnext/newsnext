import type { FeedSecretDefinition } from "@newsnext/sdk/models"
import { beforeEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({ cookie: vi.fn(), tabs: vi.fn(), createTab: vi.fn(), getTab: vi.fn(), removeTab: vi.fn(), execute: vi.fn(), get: vi.fn(), set: vi.fn(), setAccessLevel: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: {
  cookies: { get: mocks.cookie },
  windows: { getAll: async () => [{ id: 3, incognito: true, focused: true }, { id: 5, incognito: false }] },
  tabs: { query: mocks.tabs, create: mocks.createTab, get: mocks.getTab, remove: mocks.removeTab },
  scripting: { executeScript: mocks.execute },
  storage: { session: { set: vi.fn() }, local: { get: mocks.get, set: mocks.set, setAccessLevel: mocks.setAccessLevel } },
  alarms: { create: vi.fn() },
} }))
const { accessSourceSecrets } = await import("./source-secrets")
const definition: FeedSecretDefinition = { type: "localStorage", key: "accessToken", origin: "https://example.test", itemKey: "token" }
const signal = () => new AbortController().signal
let storage: Record<string, unknown>
beforeEach(() => {
  vi.resetAllMocks()
  storage = {}
  mocks.get.mockImplementation(async () => structuredClone(storage))
  mocks.set.mockImplementation(async (next) => {
    storage = structuredClone(next)
  })
  mocks.tabs.mockResolvedValue([{ id: 7 }])
  mocks.removeTab.mockResolvedValue(undefined)
  mocks.execute.mockResolvedValue([{ result: ["website-token"] }])
})

it("keeps refreshed values in persistent extension storage and invalidates changed logins", async () => {
  const input = { scope: "source", definitions: [definition] }
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "website-token" })
  expect(await accessSourceSecrets({ ...input, updates: { accessToken: "refreshed-token", undeclared: "ignored" } }, signal())).toBeNull()
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  expect(JSON.stringify(storage)).not.toContain("ignored")
  mocks.tabs.mockResolvedValue([])
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  mocks.tabs.mockResolvedValue([{ id: 7 }])
  mocks.execute.mockResolvedValue([{ result: ["new-account-token"] }])
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "new-account-token" })
  mocks.execute.mockResolvedValue([{ result: [null] }])
  expect(await accessSourceSecrets(input, signal())).toEqual({})
})

it("never caches cache:false credentials or crosses source scopes", async () => {
  const input = { scope: "one", definitions: [{ ...definition, type: "cookie" as const, cache: false }] }
  mocks.cookie.mockResolvedValue({ value: "cookie-token" })
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "cookie-token" })
  await accessSourceSecrets({ ...input, updates: { accessToken: "ignored" } }, signal())
  expect(mocks.get).not.toHaveBeenCalled()
  expect(mocks.set).not.toHaveBeenCalled()
  await accessSourceSecrets({ scope: "one", definitions: [definition], updates: { accessToken: "private-one" } }, signal())
  expect(await accessSourceSecrets({ scope: "two", definitions: [definition] }, signal())).toEqual({ accessToken: "website-token" })
})

it("clears refreshed overrides without changing website credentials", async () => {
  const input = { scope: "source", definitions: [definition] }
  await accessSourceSecrets({ ...input, updates: { accessToken: "refreshed-token" } }, signal())
  await accessSourceSecrets({ ...input, updates: { accessToken: "" } }, signal())
  expect(JSON.stringify(storage)).not.toContain("refreshed-token")
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "website-token" })
  mocks.tabs.mockResolvedValue([])
  await accessSourceSecrets({ ...input, updates: { accessToken: "" } }, signal())
  expect(await accessSourceSecrets(input, signal())).toEqual({})
})

it("serializes concurrent source caches and cancels before writing", async () => {
  await Promise.all(["one", "two"].map(scope => accessSourceSecrets({ scope, definitions: [definition], updates: { accessToken: scope } }, signal())))
  expect(await accessSourceSecrets({ scope: "one", definitions: [definition] }, signal())).toEqual({ accessToken: "one" })
  expect(await accessSourceSecrets({ scope: "two", definitions: [definition] }, signal())).toEqual({ accessToken: "two" })
  const before = JSON.stringify(storage)
  const controller = new AbortController()
  controller.abort()
  await expect(accessSourceSecrets({ scope: "cancelled", definitions: [definition] }, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  expect(JSON.stringify(storage)).toBe(before)
})

it("shares declared values across Feeds without reusing a different credential locator", async () => {
  const refresh = { ...definition, key: "refreshToken", itemKey: "refresh" }
  await accessSourceSecrets({ scope: "source", definitions: [definition], updates: { accessToken: "access" } }, signal())
  await accessSourceSecrets({ scope: "source", definitions: [refresh], updates: { refreshToken: "refresh" } }, signal())
  mocks.tabs.mockResolvedValue([])
  expect(await accessSourceSecrets({ scope: "source", definitions: [definition, refresh] }, signal())).toEqual({ accessToken: "access", refreshToken: "refresh" })
  expect(await accessSourceSecrets({ scope: "source", definitions: [{ ...definition, origin: "https://other.test" }] }, signal())).toEqual({})
})

it("restores credentials after a background restart without an open website tab", async () => {
  const input = { scope: "source", definitions: [definition] }
  await accessSourceSecrets(input, signal())
  await accessSourceSecrets({ ...input, updates: { accessToken: "refreshed-token" } }, signal())
  mocks.tabs.mockResolvedValue([])
  vi.resetModules()
  const restarted = await import("./source-secrets")
  expect(await restarted.accessSourceSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  expect(mocks.setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" })
})

it("reads same-origin credentials together and keeps different origins separate", async () => {
  mocks.execute.mockResolvedValueOnce([{ result: ["access", "refresh"] }]).mockResolvedValueOnce([{ result: ["other"] }])
  const refresh = { ...definition, key: "refreshToken", itemKey: "refresh" }
  const other = { ...definition, key: "other", origin: "https://other.test" }
  expect(await accessSourceSecrets({ scope: "source", definitions: [definition, refresh, other] }, signal())).toEqual({ accessToken: "access", refreshToken: "refresh", other: "other" })
  expect(mocks.execute).toHaveBeenCalledTimes(2)
  expect(mocks.execute.mock.calls[0]?.[0].args).toEqual(["https://example.test", ["token", "refresh"]])
})

it("preserves cached credentials on script errors, navigation and unavailable results", async () => {
  const input = { scope: "source", definitions: [definition] }
  await accessSourceSecrets({ ...input, updates: { accessToken: "refreshed" } }, signal())
  mocks.execute.mockRejectedValueOnce(new Error("Tab closed"))
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "refreshed" })
  for (const result of [[], [{ result: null }], [{ result: [42] }]]) {
    mocks.execute.mockResolvedValueOnce(result)
    expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "refreshed" })
  }
  mocks.execute.mockResolvedValueOnce([{ result: [null] }])
  expect(await accessSourceSecrets(input, signal())).toEqual({})
})

it("opens the tab declared for the credential origin before reading storage", async () => {
  const url = "https://example.test/home"
  mocks.tabs.mockResolvedValue([])
  mocks.createTab.mockResolvedValue({ id: 12 })
  mocks.getTab.mockResolvedValue({ id: 12, url, status: "complete" })
  const input = { scope: "source", definitions: [definition], tabUrls: { [definition.origin]: url } }
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "website-token" })
  expect(mocks.createTab).toHaveBeenCalledWith({ url, active: false, windowId: 5 })
  expect(mocks.execute.mock.calls[0]?.[0].target).toEqual({ tabId: 12 })
})

it.each(["renews", "times out"] as const)("closes the temporary tab when the website %s", async (outcome) => {
  vi.useFakeTimers()
  const origin = "https://idle.example.test"
  const tabUrl = `${origin}/home`
  const rejected = "server-rejected-token"
  const renewed = "website-renewed-token"
  let accessToken = rejected
  const pageStorage = { getItem: () => accessToken }
  const page = new EventTarget()
  vi.stubGlobal("location", new URL(origin))
  vi.stubGlobal("document", { readyState: "complete" })
  vi.stubGlobal("localStorage", pageStorage)
  vi.stubGlobal("window", page)
  mocks.getTab.mockResolvedValue({ id: 7, url: `${origin}/profile`, status: "complete" })
  mocks.createTab.mockResolvedValue({ id: 12 })
  mocks.execute.mockImplementation(async ({ func, args }) => [{ result: await func(...args) }])
  try {
    const input = { scope: "source", definitions: [{ ...definition, origin, refreshWhen: 401, cache: false }], tabUrls: { [origin]: tabUrl } }
    expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: rejected })
    expect(mocks.createTab).not.toHaveBeenCalled()
    const request = accessSourceSecrets({ ...input, rejected: { accessToken: rejected } }, signal())
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(3))
    if (outcome === "renews") {
      accessToken = renewed
      page.dispatchEvent(Object.assign(new Event("storage"), { storageArea: pageStorage }))
      expect(await request).toEqual({ accessToken: renewed })
    } else {
      await vi.advanceTimersByTimeAsync(8_000)
      expect(await request).toEqual({})
    }
    expect(mocks.createTab).toHaveBeenCalledExactlyOnceWith({ url: tabUrl, active: false, windowId: 5 })
    expect(mocks.removeTab).toHaveBeenCalledExactlyOnceWith(12)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.set).not.toHaveBeenCalled()
  } finally {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it("lets a just-opened request tab renew a rejected token without opening a second page", async () => {
  const tabUrl = `${definition.origin}/home`
  const rejected = "server-rejected-token"
  const renewed = "website-renewed-token"
  mocks.tabs.mockResolvedValue([])
  mocks.createTab.mockResolvedValue({ id: 12 })
  mocks.getTab.mockResolvedValue({ id: 12, url: tabUrl, status: "complete" })
  mocks.execute.mockResolvedValueOnce([{ result: [rejected] }]).mockResolvedValueOnce([{ result: [renewed] }])
  const input = { scope: "source", definitions: [{ ...definition, refreshWhen: 401, cache: false }], tabUrls: { [definition.origin]: tabUrl }, rejected: { accessToken: rejected } }
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: renewed })
  expect(mocks.createTab).toHaveBeenCalledTimes(1)
  expect(mocks.removeTab).not.toHaveBeenCalled()
})

it("checks page origin and readiness before reading storage", async () => {
  await accessSourceSecrets({ scope: "source", definitions: [definition] }, signal())
  const injected = mocks.execute.mock.calls[0]?.[0].func
  const getItem = vi.fn().mockReturnValue("value")
  vi.stubGlobal("location", { origin: "https://other.test" })
  vi.stubGlobal("document", { readyState: "complete" })
  vi.stubGlobal("localStorage", { getItem })
  try {
    expect(injected("https://example.test", ["token"])).toBeNull()
    expect(getItem).not.toHaveBeenCalled()
    vi.stubGlobal("location", { origin: "https://example.test" })
    vi.stubGlobal("document", { readyState: "loading" })
    expect(injected("https://example.test", ["token"])).toBeNull()
    vi.stubGlobal("document", { readyState: "complete" })
    expect(injected("https://example.test", ["token", "refresh"])).toEqual(["value", "value"])
  } finally {
    vi.unstubAllGlobals()
  }
})

it("keeps cached cookies on API failure but clears them after a confirmed deletion", async () => {
  const input = { scope: "source", definitions: [{ ...definition, type: "cookie" as const }] }
  mocks.cookie.mockResolvedValue({ value: "cookie-token" })
  await accessSourceSecrets(input, signal())
  mocks.cookie.mockRejectedValueOnce(new Error("Browser unavailable"))
  expect(await accessSourceSecrets(input, signal())).toEqual({ accessToken: "cookie-token" })
  mocks.cookie.mockResolvedValue(null)
  expect(await accessSourceSecrets(input, signal())).toEqual({})
})
