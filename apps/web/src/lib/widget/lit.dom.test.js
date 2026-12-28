/** @jest-environment happy-dom */
import { COLORS } from "@newsnext/shared/theme"
import { afterEach, expect, it, vi } from "bun:test"
import { css, guard, html, svg, widget, WidgetElement } from "./lit.js"

class SampleWidget extends WidgetElement {
  static properties = { expanded: { state: true } }
  static styles = css`button { font-weight: 600; }`

  constructor() {
    super()
    this.expanded = false
  }

  toggle() {
    this.expanded = !this.expanded
  }

  render() {
    return html`
      <button @click=${this.toggle}>${this.params.label} ${this.frame.layout.width} ${this.expanded}</button>
      ${this.data?.feed ? this.previewLink("feed", 0) : null}
    `
  }
}
customElements.define("sample-widget", SampleWidget)

function send(props = {}) {
  window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: {
    type: "newsnext.widget.data",
    version: 1,
    status: "ready",
    active: true,
    layout: { width: 2, height: 1 },
    params: { label: "Sample" },
    data: { feed: { items: [{ value: { url: "https://example.com/", title: ["One"] } }] } },
    ...props,
  } }))
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("uses the instance channel for storage and forwards host action errors", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(({ request }, _, [port]) => {
    port.onmessage = ({ data }) => {
      if (data.type === "cancel") return port.close()
      port.postMessage(request.method === "instance.get"
        ? { type: "data", version: 1, data: 42 }
        : { type: "error", version: 1, error: { code: "FAILED", message: "Action failed" } })
    }
  })
  expect(await widget.storage.get("count")).toBe(42)
  expect(post).toHaveBeenCalledWith({
    type: "newsnext.widget.sdk",
    version: 1,
    request: { method: "instance.get", key: "count" },
  }, "*", expect.any(Array))
  await expect(widget.actions.execute("save", 42)).rejects.toMatchObject({ code: "FAILED", message: "Action failed" })
})

it("commits Light DOM before sizing, reuses the preview anchor and retains reactive state", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  Object.defineProperty(view, "clientHeight", { get: () => view.querySelector("button") ? 64 : 0 })
  document.body.append(view)
  await view.updateComplete
  expect(view.hasAttribute("data-newsnext-pending")).toBe(true)
  expect(view.querySelector("button")).toBeNull()
  send()
  expect(view.hasAttribute("data-newsnext-pending")).toBe(true)
  await view.updateComplete
  expect(view.hasAttribute("data-newsnext-pending")).toBe(false)
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "newsnext.widget.size", height: 64 }), "*")
  const anchor = view.querySelector("a")
  expect(anchor.dataset.newsnextPreview).toBe("feed:0")
  expect(anchor.textContent).toBe("One")
  view.querySelector("button").click()
  await view.updateComplete
  send({ layout: { width: 3, height: 1 } })
  await view.updateComplete
  expect(view.querySelector("button").textContent).toBe("Sample 3 true")
  expect(view.querySelector("a")).toBe(anchor)
  send({ status: "error", stale: true, error: "Offline", refreshedAt: 123 })
  await view.updateComplete
  expect(view.frame).toMatchObject({ stale: true, error: "Offline", refreshedAt: 123 })
  expect(view.querySelector("a")).toBe(anchor)
})

it("suspends hidden updates, catches up on return and unbinds on disconnect", async () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  document.body.append(view)
  send()
  await view.updateComplete
  send({ active: false })
  await view.updateComplete
  expect(view.active).toBe(false)
  send({ active: false, params: { label: "Next" } })
  await view.updateComplete
  expect(view.querySelector("button").textContent).toBe("Sample 2 false")
  send({ params: { label: "Next" } })
  await view.updateComplete
  expect(view.querySelector("button").textContent).toBe("Next 2 false")
  view.remove()
  send()
  await view.updateComplete
  expect(view.querySelector("button").textContent).toBe("Next 2 false")
  expect(view.frame).toBeUndefined()
  document.body.append(view)
  send()
  await view.updateComplete
  expect(view.active).toBe(true)
  expect(view.querySelector("button").textContent).toBe("Sample 2 false")
})

it("retains SVG layout across cloned snapshots and redraws when the grid changes", async () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const draw = vi.fn(width => svg`<text x=${width}>${width}</text>`)
  class Chart extends WidgetElement {
    render() {
      const width = this.frame.layout.width
      return html`<svg>${guard([width], () => draw(width))}</svg>`
    }
  }
  customElements.define("sample-chart", Chart)
  const chart = document.createElement("sample-chart")
  document.body.append(chart)
  send()
  await chart.updateComplete
  const text = chart.querySelector("text")
  expect(text.namespaceURI).toBe("http://www.w3.org/2000/svg")
  send()
  await chart.updateComplete
  expect(draw).toHaveBeenCalledTimes(1)
  send({ layout: { width: 4, height: 1 } })
  await chart.updateComplete
  expect(draw).toHaveBeenCalledTimes(2)
  expect(chart.querySelector("text")).toBe(text)
  expect(text.getAttribute("x")).toBe("4")
})

it("accepts only host theme names and preserves unrelated root classes and styles", () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  document.body.append(view)
  const root = document.documentElement
  root.style.setProperty("--newsnext-theme-colors", COLORS.join(" "))
  root.style.setProperty("--custom-widget-color", "blue")
  root.classList.add("custom-widget")
  const send = (theme, source = window.parent) => {
    window.dispatchEvent(new MessageEvent("message", {
      source,
      data: { type: "newsnext.widget.theme", version: 1, theme },
    }))
  }
  try {
    for (const color of COLORS) {
      send(color)
      expect(COLORS.filter(name => root.classList.contains(name))).toEqual([color])
    }
    send("purple")
    send("teal", null)
    send("unknown")
    send("red blue")
    send({ 400: "#ffffff" })
    expect(COLORS.filter(name => root.classList.contains(name))).toEqual(["purple"])
    expect(view.theme).toBe("purple")
    expect(root.classList.contains("custom-widget")).toBe(true)
    expect(root.style.getPropertyValue("--custom-widget-color")).toBe("blue")
    expect(root.style.getPropertyValue("--color-theme-400")).toBe("")
  } finally {
    root.classList.remove(...COLORS, "custom-widget")
    root.style.removeProperty("--newsnext-theme-colors")
    root.style.removeProperty("--custom-widget-color")
  }
})

it("binds host events to one connected instance and checks sender, version and layout", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  const changed = vi.fn()
  view.addEventListener("storagechange", event => changed(event.detail))
  document.body.append(view)
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.ready", version: 1 }, "*")
  for (const layout of [undefined, { width: 1, height: 2 }, { width: 2.5, height: 2 }, { width: 2, height: 0 }]) send({ layout })
  send({ version: 2 })
  window.dispatchEvent(new MessageEvent("message", { source: null, data: {
    type: "newsnext.widget.data",
    version: 1,
    layout: { width: 2, height: 1 },
  } }))
  expect(view.frame).toBeUndefined()
  send({ widgetId: "clock", liveWidgetId: "here", data: null })
  await view.updateComplete
  expect(view.frame).toMatchObject({ widgetId: "clock", liveWidgetId: "here", data: null })
  const storage = { type: "newsnext.widget.storage", keys: ["count"] }
  send({ ...storage, keys: "count" })
  send(storage)
  expect(changed).toHaveBeenCalledExactlyOnceWith(["count"])
  view.remove()
  send(storage)
  expect(changed).toHaveBeenCalledOnce()
})

it("uses the latest completed frame and only hides the initial load", async () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  document.body.append(view)
  const pending = () => view.hasAttribute("data-newsnext-pending")
  send()
  send({ status: "loading" })
  await view.updateComplete
  expect(pending()).toBe(true)
  send()
  await view.updateComplete
  expect(pending()).toBe(false)
  send({ status: "loading" })
  await view.updateComplete
  expect(pending()).toBe(false)
})

it("keeps the initial load pending until the hidden snapshot actually renders", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  let height = 20
  Object.defineProperty(view, "clientHeight", { get: () => height })
  document.body.append(view)
  send({ status: "loading" })
  await view.updateComplete
  send({ active: false, status: "loading" })
  await view.updateComplete
  post.mockClear()
  height = 80
  const params = { label: "Loaded" }
  send({ active: false, params })
  await view.updateComplete
  expect(view.frame.status).toBe("ready")
  expect(view.querySelector("button").textContent).toBe("Sample 2 false")
  expect(view.hasAttribute("data-newsnext-pending")).toBe(true)
  expect(post).not.toHaveBeenCalled()
  send({ params })
  await view.updateComplete
  expect(view.querySelector("button").textContent).toBe("Loaded 2 false")
  expect(view.hasAttribute("data-newsnext-pending")).toBe(false)
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.size", version: 1, height }, "*")
})

it("keeps a filling view fluid through intermediate panel heights without echoing sizes", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  let resize
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback) {
      resize = callback
    }

    observe() {}
    disconnect() {}
  })
  class Panel extends SampleWidget {
    static fill = true
  }
  customElements.define("sample-panel", Panel)
  const panel = document.createElement("sample-panel")
  let height = 0
  Object.defineProperty(panel, "clientHeight", { get: () => height })
  document.body.append(panel)
  send()
  await panel.updateComplete
  expect(panel.style.height).toBe("100%")
  expect(post).toHaveBeenLastCalledWith({ type: "newsnext.widget.size", version: 1, height: 0 }, "*")
  post.mockClear()
  for (height of [450, 412, 66, 150, 154]) {
    resize()
    await panel.updateComplete
    expect(panel.frame.height).toBe(height)
  }
  expect(post).not.toHaveBeenCalled()
})

it("previews only the current snapshot and dismisses the link on disconnect", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  document.body.append(view)
  send()
  await view.updateComplete
  const anchor = view.querySelector("a")
  const url = "https://example.com/updated"
  send({ refreshedAt: 1000, data: { feed: { items: [{ value: { url, title: ["Updated"] } }] } } })
  await view.updateComplete
  expect(anchor.href).toBe(url)
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter", query: "feed", index: 0, revision: 1000, url }), "*")
  view.remove()
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
})

it("reports a failed initial render and clears the status on recovery", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  const view = document.createElement("sample-widget")
  document.body.append(view)
  vi.spyOn(view, "render").mockImplementationOnce(() => {
    throw new Error("Broken template")
  })
  send()
  await view.updateComplete
  expect(view.querySelector("button")).toBeNull()
  expect(view.hasAttribute("data-newsnext-pending")).toBe(true)
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "newsnext.widget.status", message: "Broken template" }), "*")
  send()
  await view.updateComplete
  expect(view.querySelector("button")).not.toBeNull()
  expect(view.hasAttribute("data-newsnext-pending")).toBe(false)
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "newsnext.widget.status", message: null }), "*")
})

it("reports local render failures and recovers without a new host message", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  class DetailWidget extends SampleWidget {
    render() {
      if (this.expanded) throw new Error("Broken details")
      return super.render()
    }
  }
  customElements.define("detail-widget", DetailWidget)
  const view = document.createElement("detail-widget")
  document.body.append(view)
  send()
  await view.updateComplete
  const button = view.querySelector("button")
  post.mockClear()
  button.click()
  await view.updateComplete
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.status", version: 1, message: "Broken details" }, "*")
  expect(view.querySelector("button")).toBe(button)
  button.click()
  await view.updateComplete
  expect(post).toHaveBeenLastCalledWith({ type: "newsnext.widget.status", version: 1, message: null }, "*")
  expect(view.expanded).toBe(false)
})
