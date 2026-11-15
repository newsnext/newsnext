import type { FeedSecretDefinition } from "@newsnext/sdk/models"
import { beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ cookie: vi.fn(), tabs: vi.fn(), execute: vi.fn(), get: vi.fn(), set: vi.fn(), setAccessLevel: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: {
  cookies: { get: mocks.cookie },
  tabs: { query: mocks.tabs },
  scripting: { executeScript: mocks.execute },
  storage: { local: { get: mocks.get, set: mocks.set, setAccessLevel: mocks.setAccessLevel } },
} }))
const { accessSessionSecrets } = await import("./session-secrets")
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
  mocks.execute.mockResolvedValue([{ result: "website-token" }])
})

it("keeps refreshed values in persistent extension storage and invalidates changed logins", async () => {
  const input = { scope: "source", definitions: [definition] }
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "website-token" })
  expect(await accessSessionSecrets({ ...input, updates: { accessToken: "refreshed-token", undeclared: "ignored" } }, signal())).toBeNull()
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  expect(JSON.stringify(storage)).not.toContain("ignored")
  mocks.tabs.mockResolvedValue([])
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  mocks.tabs.mockResolvedValue([{ id: 7 }])
  mocks.execute.mockResolvedValue([{ result: "new-account-token" }])
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "new-account-token" })
  mocks.execute.mockResolvedValue([{ result: null }])
  expect(await accessSessionSecrets(input, signal())).toEqual({})
})

it("never caches cache:false credentials or crosses source scopes", async () => {
  const input = { scope: "one", definitions: [{ ...definition, type: "cookie" as const, cache: false }] }
  mocks.cookie.mockResolvedValue({ value: "cookie-token" })
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "cookie-token" })
  await accessSessionSecrets({ ...input, updates: { accessToken: "ignored" } }, signal())
  expect(JSON.stringify(storage)).not.toContain("cookie-token")
  expect(JSON.stringify(storage)).not.toContain("ignored")
  await accessSessionSecrets({ scope: "one", definitions: [definition], updates: { accessToken: "private-one" } }, signal())
  expect(await accessSessionSecrets({ scope: "two", definitions: [definition] }, signal())).toEqual({ accessToken: "website-token" })
})

it("clears refreshed overrides without changing website credentials", async () => {
  const input = { scope: "source", definitions: [definition] }
  await accessSessionSecrets({ ...input, updates: { accessToken: "refreshed-token" } }, signal())
  await accessSessionSecrets({ ...input, updates: { accessToken: "" } }, signal())
  expect(JSON.stringify(storage)).not.toContain("refreshed-token")
  expect(await accessSessionSecrets(input, signal())).toEqual({ accessToken: "website-token" })
  mocks.tabs.mockResolvedValue([])
  await accessSessionSecrets({ ...input, updates: { accessToken: "" } }, signal())
  expect(await accessSessionSecrets(input, signal())).toEqual({})
})

it("serializes concurrent source caches and cancels before writing", async () => {
  await Promise.all(["one", "two"].map(scope => accessSessionSecrets({ scope, definitions: [definition], updates: { accessToken: scope } }, signal())))
  expect(await accessSessionSecrets({ scope: "one", definitions: [definition] }, signal())).toEqual({ accessToken: "one" })
  expect(await accessSessionSecrets({ scope: "two", definitions: [definition] }, signal())).toEqual({ accessToken: "two" })
  const before = JSON.stringify(storage)
  const controller = new AbortController()
  controller.abort()
  await expect(accessSessionSecrets({ scope: "cancelled", definitions: [definition] }, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  expect(JSON.stringify(storage)).toBe(before)
})

it("shares declared values across Feeds without reusing a different credential locator", async () => {
  const refresh = { ...definition, key: "refreshToken", itemKey: "refresh" }
  await accessSessionSecrets({ scope: "source", definitions: [definition], updates: { accessToken: "access" } }, signal())
  await accessSessionSecrets({ scope: "source", definitions: [refresh], updates: { refreshToken: "refresh" } }, signal())
  mocks.tabs.mockResolvedValue([])
  expect(await accessSessionSecrets({ scope: "source", definitions: [definition, refresh] }, signal())).toEqual({ accessToken: "access", refreshToken: "refresh" })
  expect(await accessSessionSecrets({ scope: "source", definitions: [{ ...definition, origin: "https://other.test" }] }, signal())).toEqual({})
})

it("restores credentials after a background restart without an open website tab", async () => {
  const input = { scope: "source", definitions: [definition] }
  await accessSessionSecrets(input, signal())
  await accessSessionSecrets({ ...input, updates: { accessToken: "refreshed-token" } }, signal())
  mocks.tabs.mockResolvedValue([])
  vi.resetModules()
  const restarted = await import("./session-secrets")
  expect(await restarted.accessSessionSecrets(input, signal())).toEqual({ accessToken: "refreshed-token" })
  expect(mocks.setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" })
})
