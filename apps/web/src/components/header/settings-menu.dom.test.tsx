/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"

vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", () => ({ getDaemonDeepLinkScheme: () => "newsnext" }))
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
  vi.stubGlobal("location", { assign })
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <SettingsMenu />, root)
  flush()
  root.querySelector<HTMLButtonElement>("button")!.click()
  expect(assign).toHaveBeenCalledExactlyOnceWith("newsnext:///settings/general")
  expect(document.querySelector("[role=dialog]")).toBeNull()
})
