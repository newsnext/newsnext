/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"

vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/daemon")>(), getDaemonDeepLinkScheme: () => "newsnext" }))
const { SettingsMenu } = await import("./settings-menu")
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
it("opens native App settings directly from the Web entry", () => {
  const assign = vi.fn()
  vi.stubGlobal("location", { assign, origin: "http://127.0.0.1:7332" })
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
