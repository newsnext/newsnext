/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"

const host = vi.hoisted(() => ({ desktop: false, open: vi.fn() }))
vi.mock("@/lib/desktop/index", () => ({ isDesktop: () => host.desktop, openDesktopSettings: host.open }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", () => ({ getDaemonDeepLinkScheme: () => "newsnext" }))
const { SettingsMenu } = await import("./settings-menu")
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  host.desktop = false
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
it("opens native App settings directly from the Web entry", () => {
  const assign = vi.fn()
  vi.stubGlobal("location", { assign })
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu />, root)
  flush()
  root.querySelector<HTMLButtonElement>("button")!.click()
  expect(assign).toHaveBeenCalledExactlyOnceWith("newsnext:///settings/general")
  expect(host.open).not.toHaveBeenCalled()
  expect(document.querySelector("[role=dialog]")).toBeNull()
})
it.each(["notifications", "shortcuts", "about"])("opens %s from the desktop category menu without mounting a settings editor", async (destination) => {
  host.desktop = true
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu />, root)
  flush()
  await resolve(() => undefined)
  flush()
  expect(root.querySelector("button[aria-label=settings]")).not.toBeNull()
  expect(host.open).not.toHaveBeenCalled()
  root.querySelector<HTMLButtonElement>("button[aria-label=settings]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }))
  await resolve(() => undefined)
  flush()
  const item = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]")).find(item => item.textContent === destination)
  expect(item).toBeDefined()
  item!.click()
  await resolve(() => undefined)
  flush()
  expect(host.open).toHaveBeenCalledExactlyOnceWith(destination)
  expect(document.querySelector("[role=dialog]")).toBeNull()
})
