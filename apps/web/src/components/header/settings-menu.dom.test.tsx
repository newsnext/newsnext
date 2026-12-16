/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { selectDaemonBackend } from "@/lib/backend"
import { afterEach, expect, it, vi } from "bun:test"

vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/daemon")>(), getDaemonDeepLinkScheme: () => "newsnext" }))
const { SettingsMenu } = await import("./settings-menu")
const { setDaemonBackend } = await import("@/lib/daemon")
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  setDaemonBackend("")
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
it("opens native App settings directly from the Web entry", () => {
  const assign = vi.fn()
  vi.stubGlobal("location", { assign, origin: "http://localhost:7332" })
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu />, root)
  flush()
  root.querySelector<HTMLButtonElement>("button")!.click()
  expect(assign).toHaveBeenCalledExactlyOnceWith("newsnext:///settings/general")
  expect(document.querySelector("[role=dialog]")).toBeNull()
})

it("shows the remote daemon address and directs the user to its host", async () => {
  const assign = vi.fn()
  vi.stubGlobal("location", { assign, origin: "http://192.168.0.20:7444" })
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu />, root)
  flush()
  root.querySelector<HTMLButtonElement>("button")!.click()
  await vi.waitFor(() => {
    const dialog = document.querySelector("[role=dialog]")
    expect(dialog?.textContent).toContain("192.168.0.20:7444")
    expect(dialog?.textContent).toContain("settingsOnHost")
  })
  expect(assign).not.toHaveBeenCalled()
})

it("offers a deferred hosted update alongside remote connection details", async () => {
  vi.stubGlobal("location", { origin: "https://web.newsnext.app" })
  const update = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu onSwitch={selectDaemonBackend} onRefresh={update} />, root)
  flush()
  expect(root.querySelector("button")?.getAttribute("aria-label")).toContain("updateReady")
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(document.querySelector("[role=dialog]")?.textContent).toContain("refresh"))
  const action = Array.from(document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")).find(button => button.textContent === "refresh")
  action!.click()
  expect(update).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull())
})

it("lets the standalone Web UI switch away from a local daemon without an update", async () => {
  const assign = vi.fn()
  vi.stubGlobal("location", { assign, origin: "http://localhost:7333" })
  setDaemonBackend("http://localhost:2333")
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu onSwitch={selectDaemonBackend} />, root)
  flush()
  const trigger = root.querySelector("button")!
  expect(trigger.title).toContain("localhost:2333")
  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=menu]")?.textContent).toContain("backendSwitch"))
  const menu = document.querySelector<HTMLElement>("[role=menu]")!
  expect(menu.textContent).toContain("settings")
  expect(menu.textContent).not.toContain("refresh")
  menu.querySelector<HTMLElement>("[role=menuitem]")!.click()
  await vi.waitFor(() => expect(document.querySelector("[role=menu]")).toBeNull())
  expect(assign).toHaveBeenCalledExactlyOnceWith("/?connect=1")
})
