/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { I18nRuntimeContext } from "@/lib/i18n"
import { useDesktopNavigation } from "./use-desktop-navigation"

const mocks = vi.hoisted(() => ({
  peek: vi.fn(),
  external: vi.fn(),
  unsubscribe: vi.fn(),
  subscribe: vi.fn(),
  routeErrors: vi.fn(),
  offRouteErrors: vi.fn(),
  preference: "peek" as "peek" | "system",
}))
vi.mock("@/lib/desktop/index", () => ({ isDesktop: () => true, openDesktopPeek: mocks.peek, openDesktopExternal: mocks.external }))
vi.mock("@/store/settings", () => ({ linkOpening: () => mocks.preference }))
vi.mock("@/lib/mygo.gen", () => ({ events: { desktopLinkRequested: { on: mocks.subscribe } } }))
vi.mock("@/lib/desktop/route-requests", () => ({ subscribeToDesktopRouteErrors: mocks.routeErrors }))
const disposers: Array<() => void> = []
beforeEach(() => {
  mocks.peek.mockResolvedValue(undefined)
  mocks.external.mockResolvedValue(undefined)
  mocks.routeErrors.mockReturnValue(mocks.offRouteErrors)
})
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.resetAllMocks()
  mocks.preference = "peek"
})
async function mount() {
  const notify = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  const Content = () => {
    useDesktopNavigation(notify)
    return <a href="https://example.com/article">Article</a>
  }
  const dispose = render(() => (
    <I18nRuntimeContext value={{ locale: "en", preference: "en" }}>
      <Content />
    </I18nRuntimeContext>
  ), root)
  disposers.push(dispose)
  flush()
  await resolve(() => undefined)
  flush()
  return { root, notify, dispose }
}
it("reads the latest preference for both anchor clicks and native window.open requests", async () => {
  const { root } = await mount()
  root.querySelector("a")!.click()
  expect(mocks.peek).toHaveBeenCalledExactlyOnceWith("https://example.com/article")
  mocks.preference = "system"
  root.querySelector("a")!.click()
  expect(mocks.external).toHaveBeenCalledExactlyOnceWith("https://example.com/article")
  const receive = mocks.subscribe.mock.calls[0]![0] as (url: string) => void
  receive("https://example.com/popup")
  expect(mocks.external).toHaveBeenLastCalledWith("https://example.com/popup")
  expect(mocks.peek).toHaveBeenCalledOnce()
})
it.each(["peek", "system"] as const)("switches %s links only for the Shift click", async (preference) => {
  mocks.preference = preference
  const { root } = await mount()
  const link = root.querySelector("a")!
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }))
  const alternate = preference === "peek" ? mocks.external : mocks.peek
  const primary = preference === "peek" ? mocks.peek : mocks.external
  expect(alternate).toHaveBeenCalledExactlyOnceWith(link.href)
  expect(primary).not.toHaveBeenCalled()
  expect(mocks.preference).toBe(preference)
  link.click()
  expect(primary).toHaveBeenCalledExactlyOnceWith(link.href)
  expect(alternate).toHaveBeenCalledOnce()
})
it("shows an error through the existing header notification when opening fails", async () => {
  mocks.preference = "system"
  mocks.external.mockRejectedValue(new Error("Could not open"))
  const { root, notify } = await mount()
  root.querySelector("a")!.click()
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith({ tone: "error", title: "Could not open link", description: "Please try opening the link again." }))
  expect(mocks.peek).not.toHaveBeenCalled()
  expect(mocks.external).toHaveBeenCalledOnce()
})
it("removes document and native listeners when the owner unmounts", async () => {
  const { root, dispose } = await mount()
  dispose()
  const anchor = document.createElement("a")
  anchor.href = "https://example.com/article"
  root.append(anchor)
  anchor.click()
  expect(mocks.peek).not.toHaveBeenCalled()
  expect(mocks.unsubscribe).toHaveBeenCalledOnce()
  expect(mocks.offRouteErrors).toHaveBeenCalledOnce()
})

it("shows native route failures through the same header notification", async () => {
  const { notify } = await mount()
  const receive = mocks.routeErrors.mock.calls[0]![0] as () => void
  receive()
  expect(notify).toHaveBeenCalledExactlyOnceWith({ tone: "error", title: "Could not open link", description: "Please try opening the link again." })
})
