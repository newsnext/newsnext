/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({ query: vi.fn(), get: vi.fn(), create: vi.fn(), executeScript: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: { tabs: { query: mocks.query, get: mocks.get, create: mocks.create }, scripting: { executeScript: mocks.executeScript } } }))
const { readPage, openLogin } = await import("./page-reader")
afterEach(() => vi.resetAllMocks())
it("reads a unique matching tab and rejects navigation", async () => {
  mocks.query.mockResolvedValue([{ id: 1, url: "https://example.test/items" }])
  mocks.get.mockResolvedValue({ id: 1, url: "https://example.test/items" })
  mocks.executeScript.mockResolvedValue([{ result: { url: "https://example.test/items", title: "News", values: [["Post"]], truncated: false } }])
  expect(await readPage("https://example.test/items", [{ select: "h1" }], new AbortController().signal)).toHaveProperty("values", [["Post"]])
  mocks.get.mockResolvedValue({ url: "https://example.test/login" })
  await expect(readPage("https://example.test/items", [{ select: "h1" }], new AbortController().signal)).rejects.toThrow("Page changed")
  expect(mocks.create).not.toHaveBeenCalled()
})
it("bounds DOM extraction and reports truncation", async () => {
  document.body.innerHTML = `<article>${"x".repeat(20000)}</article>`
  mocks.query.mockResolvedValue([{ id: 1, url: "https://example.test/" }])
  mocks.get.mockResolvedValue({ url: "https://example.test/" })
  mocks.executeScript.mockImplementation(async ({ func, args }) => {
    vi.stubGlobal("location", { href: "https://example.test/" })
    try {
      return [{ result: func(...args) }]
    } finally {
      vi.unstubAllGlobals()
    }
  })
  const result = await readPage("https://example.test/", [{ select: "article", all: true }], new AbortController().signal) as { values: string[][], truncated: boolean }
  expect(result.values[0]?.[0]).toHaveLength(16 * 1024)
  expect(result.truncated).toBe(true)
})
it("rejects ambiguous tabs, invalid URLs and oversized selectors", async () => {
  const signal = new AbortController().signal
  mocks.query.mockResolvedValue([{ id: 1, url: "https://example.test/" }, { id: 2, url: "https://example.test/" }])
  await expect(readPage("https://example.test/", [{ select: "h1" }], signal)).rejects.toThrow("Multiple")
  await expect(readPage("file:///private/file", [{ select: "h1" }], signal)).rejects.toThrow("Invalid page")
  await expect(readPage("https://example.test/", Array.from({ length: 33 }, () => ({ select: "h1" })), signal)).rejects.toThrow("selectors")
  await expect(openLogin("javascript:alert(1)", signal)).rejects.toThrow("Invalid login")
  expect(mocks.executeScript).not.toHaveBeenCalled()
})
it("opens login in the connected browser without inspecting a page", async () => {
  await expect(openLogin("https://example.test/login", new AbortController().signal)).resolves.toEqual({})
  expect(mocks.create).toHaveBeenCalledWith({ url: "https://example.test/login", active: true })
  expect(mocks.executeScript).not.toHaveBeenCalled()
})
