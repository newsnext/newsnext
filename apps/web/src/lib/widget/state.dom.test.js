/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { html, widget, WidgetElement } from "./lit.js"
import { persisted } from "./state.js"

class Preferences extends WidgetElement {
  volume = persisted(this, "volume", 60, n => Number.isFinite(n) && n >= 0 && n <= 100)

  render() {
    return html`<output>${this.volume.value}</output>`
  }
}
customElements.define("test-preferences", Preferences)

function send(message) {
  window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { version: 1, ...message } }))
}

function mount(liveWidgetId) {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("test-preferences")
  document.body.append(view)
  send({ type: "newsnext.widget.data", active: true, liveWidgetId, layout: { width: 2, height: 1 }, status: "ready" })
  return view
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it("keeps unsaved preview edits local", async () => {
  const get = vi.spyOn(widget.storage, "get").mockResolvedValue(12)
  const set = vi.spyOn(widget.storage, "set").mockResolvedValue(null)
  const view = mount()
  await view.updateComplete
  view.volume.value = 37
  await view.updateComplete
  expect(view.textContent).toBe("37")
  expect(get).not.toHaveBeenCalled()
  expect(set).not.toHaveBeenCalled()
})

it("hydrates once, handles external edits and deletion, and ignores late replies after detach", async () => {
  const get = vi.spyOn(widget.storage, "get").mockResolvedValue(17)
  const set = vi.spyOn(widget.storage, "set").mockResolvedValue(null)
  const view = mount("saved")
  await vi.waitFor(() => expect(view.textContent).toBe("17"))
  const notify = (...keys) => send({ type: "newsnext.widget.storage", keys })
  notify("other")
  expect(get).toHaveBeenCalledTimes(1)
  get.mockResolvedValueOnce(null)
  notify("volume")
  await vi.waitFor(() => expect(view.textContent).toBe("60"))
  const late = Promise.withResolvers()
  get.mockReturnValueOnce(late.promise)
  notify("volume")
  view.remove()
  notify("volume")
  late.resolve(91)
  await late.promise
  expect(view.volume.value).toBe(60)
  expect(get).toHaveBeenCalledTimes(3)
  expect(set).not.toHaveBeenCalled()
})

it("preserves edits during hydration and serializes writes for a busy preference", async () => {
  const read = Promise.withResolvers()
  const first = Promise.withResolvers()
  vi.spyOn(widget.storage, "get").mockReturnValueOnce(read.promise).mockResolvedValue(55)
  const set = vi.spyOn(widget.storage, "set").mockReturnValueOnce(first.promise).mockResolvedValue(null)
  const view = mount("saved")
  await view.updateComplete
  view.volume.value = 28
  view.volume.value = 40
  view.volume.value = 55
  view.volume.value = -1
  read.resolve(12)
  await read.promise
  expect(view.volume.value).toBe(55)
  expect(set).toHaveBeenCalledExactlyOnceWith("volume", 28)
  first.resolve()
  await vi.waitFor(() => expect(set).toHaveBeenLastCalledWith("volume", 55))
  expect(set).toHaveBeenCalledTimes(2)
})

it("restores the stored value on write failure and clears the message on retry", async () => {
  const get = vi.spyOn(widget.storage, "get").mockResolvedValue(20)
  vi.spyOn(widget.storage, "set").mockRejectedValueOnce(new Error("Write failed")).mockResolvedValue(null)
  const view = mount("saved")
  const status = vi.spyOn(view, "reportStatus")
  await vi.waitFor(() => expect(view.textContent).toBe("20"))
  view.volume.value = 40
  await vi.waitFor(() => expect(view.volume.value).toBe(20))
  expect(status).toHaveBeenLastCalledWith("Write failed")
  get.mockResolvedValue(35)
  view.volume.value = 35
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith(null))
  expect(view.volume.value).toBe(35)
})
