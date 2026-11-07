import type { DesktopSettings } from "@/lib/mygo.gen"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { I18nRuntimeContext } from "@/lib/i18n"
import { DesktopAppSettings } from "./native-settings"

const native = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/lib/mygo.gen", () => ({ Desktop: { getSettings: native.read } }))
const disposers: Array<() => void> = []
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
function snapshot(revision: number): DesktopSettings {
  return { revision, iconColor: "red", tab: "general", openRequested: false, icons: [{ id: "red", hex: "#f00" }], installing: false, installPath: "", installError: "", updatesAvailable: true, automaticUpdates: false, version: "1.0.0" }
}
function mount(section: () => "appearance" | "general" | "connections" | "data", client = new QueryClient()) {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <I18nRuntimeContext value={{ locale: "en", preference: "en", setPreference() {} }}>
        <DesktopAppSettings section={section()} />
      </I18nRuntimeContext>
    </QueryClientProvider>
  ), root)
  disposers.push(() => {
    dispose()
    client.clear()
  })
  return root
}
it("shows desktop controls when the initial native settings read resolves", async () => {
  let complete!: (settings: DesktopSettings) => void
  native.read.mockImplementation(() => new Promise<DesktopSettings>((done) => {
    complete = done
  }))
  const root = mount(() => "appearance")
  await settle()
  await vi.waitFor(() => expect(native.read).toHaveBeenCalledOnce())
  expect(root.querySelector("[role=radiogroup]")).toBeNull()
  complete(snapshot(1))
  await vi.waitFor(() => expect(root.querySelector("[role=radiogroup]")).not.toBeNull())
})
it("updates desktop sections and retains icon controls across new snapshots", async () => {
  const client = new QueryClient()
  client.setQueryData(["desktop-settings"], snapshot(1))
  const [section, setSection] = createSignal<"appearance" | "general">("appearance")
  const root = mount(section, client)
  await settle()
  const icon = root.querySelector("[data-slot=radio-group-item]")
  expect(icon).not.toBeNull()
  client.setQueryData(["desktop-settings"], { ...snapshot(2), icons: [{ id: "red", hex: "#f33" }] })
  await settle()
  expect(root.querySelector("[data-slot=radio-group-item]")).toBe(icon)
  setSection("general")
  await settle()
  expect(root.querySelector("[role=radiogroup]")).toBeNull()
  expect(root.textContent).toContain("NewsNext 1.0.0")
})
