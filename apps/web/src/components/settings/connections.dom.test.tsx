import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { I18nRuntimeContext } from "@/lib/i18n"
import { ConnectionsSettings } from "./connections"

const mocks = vi.hoisted(() => ({
  status: {
    browsers: [
      { id: "local", browser: "chrome", extensionVersion: "1", connected: true },
      { id: "selected", browser: "chrome", extensionVersion: "1", connected: true },
    ],
    selectedBrowserId: "selected",
    revision: "1",
    readonly: false,
  } as BrowserConnectionsStatus,
  currentId: "local",
  call: vi.fn(),
}))
vi.mock("@/hooks/use-browser-connection", () => ({ useBrowserConnection: () => ({ data: mocks.status, isPending: false, isError: false }) }))
vi.mock("@/hooks/use-current-browser", () => ({ useCurrentBrowser: () => ({ data: mocks.currentId }) }))
vi.mock("@/lib/desktop/index", () => ({ isDesktop: () => false }))
vi.mock("@/lib/daemon", () => ({ daemonCall: mocks.call, getDaemonBackend: () => location.origin, selectDaemonBackend() {} }))
vi.mock("./web-access", () => ({ WebAccessSettingsSection: () => null }))

const disposers: (() => void)[] = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.clearAllMocks()
})
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
async function mount() {
  const root = document.createElement("div")
  document.body.append(root)
  const client = new QueryClient()
  disposers.push(() => client.clear())
  disposers.push(render(() => (
    <QueryClientProvider client={client}>
      <I18nRuntimeContext value={{ locale: "zh-CN", preference: "zh-CN", setPreference() {} }}>
        <ConnectionsSettings />
      </I18nRuntimeContext>
    </QueryClientProvider>
  ), root))
  await settle()
  return root
}

it("distinguishes this browser from the application's selected connection without switching it", async () => {
  const root = await mount()
  const trigger = root.querySelector<HTMLElement>("button[aria-label='使用的浏览器']")!
  expect(trigger.textContent).toContain("selected")
  expect(trigger.textContent).not.toContain("当前浏览器")
  trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0, pointerId: 1 }))
  await settle()
  const options = [...document.querySelectorAll<HTMLElement>("[data-slot=select-item]")]
  const local = options.find(option => option.title === "chrome · local")!
  const selected = options.find(option => option.title === "chrome · selected")!
  expect(local.textContent).toContain("当前浏览器")
  expect(local.getAttribute("aria-selected")).toBe("false")
  expect(selected.textContent).not.toContain("当前浏览器")
  expect(selected.getAttribute("aria-selected")).toBe("true")
  expect(mocks.call).not.toHaveBeenCalled()
})
