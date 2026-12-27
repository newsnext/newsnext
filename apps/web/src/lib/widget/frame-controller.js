import { bindLinkPreviews } from "./link-previews.js"

function post(type, payload) {
  parent.postMessage({ type, version: 1, ...payload }, "*")
}

/** The root element owns one Lit controller for the lifetime of its iframe. */
export class FrameController {
  #host
  #events
  #dismissPreview
  #reportedHeight
  #failed = false

  constructor(host) {
    this.#host = host
    host.addController(this)
  }

  hostConnected() {
    const host = this.#host
    host.setAttribute("data-newsnext-pending", "")
    if (host.constructor.fill) host.style.height = "100%"
    this.#events = new AbortController()
    const { signal } = this.#events
    this.#dismissPreview = bindLinkPreviews(host, () => host.frame?.refreshedAt ?? 0, signal)
    window.addEventListener("message", this.#receive, { signal })
    this.#resize.observe(host)
    post("newsnext.widget.ready")
  }

  hostDisconnected() {
    this.#dismissPreview()
    this.#events.abort()
    this.#resize.disconnect()
    this.#reportedHeight = undefined
    this.#failed = false
    this.#host.frame = undefined
    this.#host.active = false
  }

  // Lit skips this hook when shouldUpdate vetoes a hidden update.
  hostUpdated() {
    const host = this.#host
    if (!host.active) {
      // Natural content can change height while the observer is paused.
      if (!host.constructor.fill) this.#reportedHeight = undefined
      return
    }
    if (this.#failed) this.reportStatus(null)
    if (host.frame.status !== "loading") host.removeAttribute("data-newsnext-pending")
    // Measure on first render and resume. The observer handles later layout changes.
    if (this.#reportedHeight === undefined) this.#reportSize()
  }

  #receive = ({ source, data }) => {
    if (source !== parent || data?.version !== 1) return
    const host = this.#host
    if (data.type === "newsnext.widget.theme") {
      const root = host.ownerDocument.documentElement
      const colors = getComputedStyle(root).getPropertyValue("--newsnext-theme-colors").trim().split(/\s+/)
      if (!data.theme || !colors.includes(data.theme) || host.theme === data.theme) return
      root.classList.remove(...colors)
      root.classList.add(data.theme)
      host.theme = data.theme
    } else if (data.type === "newsnext.widget.storage") {
      if (!Array.isArray(data.keys)) return
      host.dispatchEvent(new CustomEvent("storagechange", { detail: data.keys }))
    } else if (data.type === "newsnext.widget.data") {
      const layout = data.layout
      if (typeof data.active !== "boolean" || !Number.isSafeInteger(layout?.width) || layout.width < 2
        || !Number.isSafeInteger(layout.height) || layout.height < 1) return
      host.active = data.active
      this.#setFrame(data)
    }
  }

  #setFrame(payload) {
    this.#dismissPreview()
    const host = this.#host
    host.frame = { ...payload, width: host.clientWidth, height: host.clientHeight }
  }

  #resize = new ResizeObserver(() => {
    const host = this.#host
    const frame = host.frame
    if (!frame || !host.active || host.isUpdatePending) return
    this.#reportSize()
    const widthChanged = Math.abs(host.clientWidth - frame.width) >= 2
    const heightChanged = host.constructor.fill
      ? host.clientHeight !== frame.height
      : Math.abs(host.clientHeight - frame.height) >= 8
    if (widthChanged || heightChanged) this.#setFrame(frame)
  })

  #reportSize() {
    // Height zero lets the host keep a filling view at 100% of its panel.
    const height = this.#host.constructor.fill ? 0 : this.#host.clientHeight
    if (this.#reportedHeight === height) return
    this.#reportedHeight = height
    post("newsnext.widget.size", { height })
  }

  reportStatus(message) {
    this.#failed = false
    post("newsnext.widget.status", { message })
  }

  reportError(error) {
    console.error(error)
    this.reportStatus(String(error?.message || error))
    this.#failed = true
  }
}
