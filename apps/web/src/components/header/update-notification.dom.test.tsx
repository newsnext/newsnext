/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { selectDaemonBackend } from "@/lib/backend"
import { I18nRuntimeContext } from "@/lib/i18n"
import { watchUpdates } from "@/lib/pwa-update"
import { HEADER_NOTIFICATION_DURATION } from "./notification"
import { SettingsMenu } from "./settings-menu"
import { useNotificationFeature } from "./title-island/notification-feature"
import { useUpdateNotification } from "./use-update-notification"

function UpdateIsland() {
  const update = useUpdateNotification()
  const feature = useNotificationFeature(update.notification, update.dismiss)
  return (
    <>
      {feature()?.content}
      {update.deferred() && <SettingsMenu onSwitch={selectDaemonBackend} onRefresh={update.deferred()} />}
    </>
  )
}

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  Reflect.deleteProperty(navigator, "serviceWorker")
  vi.restoreAllMocks()
})

function mount(page = "first") {
  dispose?.()
  const worker = Object.assign(new EventTarget(), { state: "activated" })
  const workers = Object.assign(new EventTarget(), { controller: worker })
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers })
  watchUpdates(page)
  const root = document.createElement("div")
  document.body.replaceChildren(root)
  dispose = render(() => <I18nRuntimeContext value={{ locale: "en", preference: "en" }}><UpdateIsland /></I18nRuntimeContext>, root)
  function announce(version: string, source: EventTarget = worker) {
    const message = new MessageEvent("message", { data: { type: "newsnext-version", version } })
    Object.defineProperty(message, "source", { value: source })
    workers.dispatchEvent(message)
  }
  return { root, worker, announce }
}

it("prompts only after activation and reloads only the window whose user clicks Refresh", async () => {
  const reload = vi.spyOn(location, "reload").mockImplementation(() => {})
  const { root, worker, announce } = mount()
  announce("first")
  announce("second", new EventTarget())
  worker.state = "activating"
  announce("second")
  flush()
  expect(root.textContent).toBe("")
  worker.state = "activated"
  worker.dispatchEvent(new Event("statechange"))
  await vi.waitFor(() => expect(root.textContent).toContain("A new version is ready"))
  expect(reload).not.toHaveBeenCalled()
  expect(root.querySelector("button")?.textContent).toBe("Refresh")
  root.querySelector("button")!.click()
  expect(reload).toHaveBeenCalledOnce()
  const timers = vi.spyOn(window, "setTimeout")
  const next = mount("second")
  await vi.waitFor(() => expect(next.root.textContent).toContain("Updated to the latest version"))
  const done = timers.mock.calls.find(([, delay]) => delay === 3000)?.[0]
  if (typeof done !== "function") throw new Error("Missing success timeout")
  done()
  await vi.waitFor(() => expect(next.root.textContent).toBe(""))
})

it("does not prompt on first install or when an activation fails", () => {
  const { root, worker, announce } = mount()
  announce("first")
  worker.state = "activating"
  announce("second")
  worker.state = "redundant"
  worker.dispatchEvent(new Event("statechange"))
  flush()
  expect(root.textContent).toBe("")
})

async function deferUpdate() {
  const timers = vi.spyOn(window, "setTimeout")
  const view = mount()
  view.announce("second")
  await vi.waitFor(() => expect(view.root.textContent).toContain("Refresh"))
  const dismiss = timers.mock.calls.find(([, delay]) => delay === HEADER_NOTIFICATION_DURATION)?.[0]
  if (typeof dismiss !== "function") throw new Error("Missing Island notification timeout")
  dismiss()
  await vi.waitFor(() => expect(view.root.querySelector("[aria-label*=ready]")).not.toBeNull())
  return view
}

it("keeps the same update dismissed and prompts again for a newer active build", async () => {
  const { root, announce } = await deferUpdate()
  announce("second")
  expect(root.textContent).toBe("")
  announce("third")
  await vi.waitFor(() => expect(root.textContent).toContain("Refresh"))
})

it("allows refreshing later from settings without another activation", async () => {
  const reload = vi.spyOn(location, "reload").mockImplementation(() => {})
  const { root } = await deferUpdate()
  root.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=menu]")?.textContent).toContain("Refresh"))
  expect(document.querySelector("[role=menu]")?.textContent).toContain("Settings")
  document.querySelector<HTMLElement>("[role=menuitem]")!.click()
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
})
