/* Built-in view runtime served by the Web host at /widgets/newsnext.js.
 * Implements the custom-view host protocol (ready/status/size/data messages)
 * and the grid-span layout engine so widget documents only render content.
 * Import it as a module: import { createView } from "/widgets/newsnext.js"
 * See the shared NewsNext Widget guideline for the full contract. */

const PROTOCOL_VERSION = 1

/** Half-LiveCard grid metrics shared with the host's Next Layer grid. */
export const GRID = Object.freeze({ unitWidth: 188, unitHeight: 238, gutter: 24, defaultChrome: 50 })

/** Creates one element with an optional class and text content. */
export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** Compact relative time: "now", "5m", "3h", "2d". */
export function relTime(at, now = Date.now()) {
  const min = Math.max(0, Math.round((now - at) / 60000))
  if (min < 1) return "now"
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/** Locale-formatted count with naive plural: "3 items". */
export function plural(count, noun, format = new Intl.NumberFormat()) {
  return `${format.format(count)} ${noun}${count === 1 ? "" : "s"}`
}

/** Standard preview link; entry is a { value: NewsItem, metadata?, feedId? } envelope. */
export function createPreviewLink(query, index, entry, label) {
  if (typeof query !== "string" || !query.trim() || query.length > 128
    || !Number.isInteger(index) || index < 0 || index >= 10000) {
    throw new TypeError("Invalid Widget preview reference")
  }
  const item = entry?.value
  const url = new URL(item?.url)
  if (!["http:", "https:"].includes(url.protocol) || url.href.length > 8192) throw new TypeError("Widget preview requires a bounded HTTP(S) item URL")
  const anchor = document.createElement("a")
  anchor.href = url.href
  anchor.target = "_blank"
  anchor.rel = "noopener noreferrer"
  anchor.dataset.newsnextPreview = `${query}:${index}`
  anchor.textContent = label ?? (item.title ?? []).map(part => typeof part === "string" ? part : part.name).join(" ")
  return anchor
}

/** Opt-in anchors address the current data snapshot with data-newsnext-preview="query:index". */
export function bindLinkPreviews(root, getRevision) {
  let current = null
  let engaged = false
  const post = message => parent.postMessage({ type: "newsnext.widget.preview", version: PROTOCOL_VERSION, ...message }, "*")
  const anchorFor = target => target instanceof Element ? target.closest("a[data-newsnext-preview]") : null
  const enter = (event) => {
    if (event.pointerType === "touch") return
    const anchor = anchorFor(event.target)
    if (!anchor) {
      if (engaged) post({ action: "leave" })
      return
    }
    if (!root.contains(anchor) || anchor.contains(event.relatedTarget)) return
    let url
    try {
      url = new URL(anchor.href)
    } catch {
      return
    }
    if (!["http:", "https:"].includes(url.protocol)) return
    const reference = anchor.getAttribute("data-newsnext-preview") || ""
    const separator = reference.lastIndexOf(":")
    const query = reference.slice(0, separator)
    const position = reference.slice(separator + 1)
    if (separator < 1 || !query.trim() || query.length > 128 || !/^(?:0|[1-9]\d{0,3})$/.test(position)) return
    const index = Number(position)
    const rect = anchor.getBoundingClientRect()
    current = anchor
    engaged = true
    post({ action: "enter", query, index, revision: getRevision(), url: url.href, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } })
  }
  const leave = (event) => {
    const anchor = anchorFor(event.target)
    if (!anchor || anchor !== current || anchor.contains(event.relatedTarget)) return
    current = null
    post({ action: "leave" })
  }
  const dismiss = () => {
    if (!engaged) return
    current = null
    engaged = false
    post({ action: "dismiss" })
  }
  const keydown = (event) => {
    if (event.key === "Escape") dismiss()
  }
  root.addEventListener("pointerover", enter)
  root.addEventListener("pointerout", leave)
  root.addEventListener("focusin", enter)
  root.addEventListener("focusout", leave)
  root.addEventListener("keydown", keydown)
  // Clicking the host preview blurs this frame before click. The shared host
  // owns window/visibility dismissal; frame blur is an internal focus transfer.
  window.addEventListener("pagehide", dismiss)
  window.addEventListener("scroll", dismiss, true)
  return {
    dismiss,
    dispose() {
      dismiss()
      root.removeEventListener("pointerover", enter)
      root.removeEventListener("pointerout", leave)
      root.removeEventListener("focusin", enter)
      root.removeEventListener("focusout", leave)
      root.removeEventListener("keydown", keydown)
      window.removeEventListener("pagehide", dismiss)
      window.removeEventListener("scroll", dismiss, true)
    },
  }
}

/**
 * Wires a custom view to the host. `render(frame)` runs on every data message
 * and every layout change; the frame carries the parsed payload plus the
 * measured box and grid span:
 *
 *   { root, width, height, span: { w, h }, active, status, stale, data,
 *     params, reportStatus, previewLink(query, index, label?) }
 *
 * With `fill: true` the runtime owns sizing: it grows html/body/root to the
 * card's content panel, calibrates the shell chrome from the first measured
 * card, and reports the exact panel height of any span to the host before it
 * resizes, so the content always matches the card without scrolling.
 */
export function createView({ widgetId, root, fill = false, render }) {
  let latest = null
  const linkPreviews = bindLinkPreviews(root, () => latest?.refreshedAt ?? 0)
  let span = null
  let chrome = GRID.defaultChrome
  let chromeKnown = false
  let laidOutHeight = 0
  let laidOutWidth = 0

  if (fill) {
    document.documentElement.style.height = "100%"
    document.body.style.height = "100%"
  }

  const reportStatus = message =>
    parent.postMessage({ type: "newsnext.widget.status", version: PROTOCOL_VERSION, message }, "*")

  function panelHeight(units) {
    return units * GRID.unitHeight + (units - 1) * GRID.gutter - chrome
  }

  // Stay fluid until the first layout and a reliable chrome measurement arrive.
  const pinned = () => fill && Boolean(span && chromeKnown)

  function desiredHeight() {
    return pinned() ? panelHeight(span.h) : root.clientHeight
  }

  // A transient mount measurement must not pin the iframe to an empty height.
  function reportSize() {
    let height = Math.ceil(desiredHeight())
    if (fill && !span) {
      height = 0
    } else if (fill && !chromeKnown) {
      const measuredChrome = span.h * GRID.unitHeight + (span.h - 1) * GRID.gutter - root.clientHeight
      if (measuredChrome >= 20 && measuredChrome <= 160 && root.clientHeight >= 100) {
        chrome = measuredChrome
        chromeKnown = true
        height = Math.ceil(desiredHeight())
      } else {
        height = 0
      }
    }
    parent.postMessage({ type: "newsnext.widget.size", version: PROTOCOL_VERSION, height }, "*")
  }

  function resolveSpan(layout) {
    if (!layout || !Number.isSafeInteger(layout.width) || layout.width < 2
      || !Number.isSafeInteger(layout.height) || layout.height < 1) {
      return null
    }
    return { w: layout.width, h: layout.height }
  }

  function draw() {
    linkPreviews.dismiss()
    const height = desiredHeight()
    laidOutHeight = height
    laidOutWidth = root.clientWidth
    if (fill) root.style.height = pinned() ? `${height}px` : "100%"
    render({
      root,
      width: root.clientWidth,
      height,
      span,
      active: latest?.active !== false,
      status: latest?.status ?? "loading",
      stale: latest?.stale ?? false,
      data: latest?.data,
      params: latest?.params ?? {},
      reportStatus,
      previewLink: (query, index, label) => createPreviewLink(query, index, latest?.data?.[query]?.items?.[index], label),
    })
    reportSize()
  }

  function handle(payload) {
    const layout = resolveSpan(payload.layout)
    if (!layout) return
    span = layout
    latest = payload
    draw()
  }

  const resizeObserver = new ResizeObserver(() => {
    reportSize()
    if (!latest || latest.status !== "ready" || !span) return
    const widthMoved = Math.abs(root.clientWidth - laidOutWidth) >= 2
    const heightSettled = Math.abs(root.clientHeight - laidOutHeight) >= 8
    if (widthMoved || heightSettled) draw()
  })
  resizeObserver.observe(root)

  const receive = (event) => {
    if (event.source !== window.parent) return
    const data = event.data
    if (!data || data.type !== "newsnext.widget.data" || data.version !== PROTOCOL_VERSION) return
    if (widgetId && data.widgetId !== widgetId) return
    handle(data)
  }
  window.addEventListener("message", receive)

  parent.postMessage({ type: "newsnext.widget.ready", version: PROTOCOL_VERSION }, "*")
  return {
    dispose() {
      linkPreviews.dispose()
      resizeObserver.disconnect()
      window.removeEventListener("message", receive)
    },
  }
}

// Instance identity belongs to the host. The frame never supplies a placement ID.
function invoke(method, args) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const finish = () => {
      clearTimeout(timeout)
      port1.postMessage({ type: "cancel", version: 1 })
      port1.close()
    }
    const timeout = setTimeout(() => {
      finish()
      reject(new Error("Widget request timed out"))
    }, 60000)
    port1.onmessage = ({ data }) => {
      finish()
      if (data.type === "data") resolve(data.data)
      else reject(Object.assign(new Error(data.error?.message ?? data.message ?? "Widget request failed"), { code: data.error?.code }))
    }
    try {
      parent.postMessage({ type: "newsnext.widget.sdk", version: 1, request: { method: `instance.${method}`, ...args } }, "*", [port2])
      port1.postMessage({ type: "next", version: 1 })
    } catch (error) {
      finish()
      reject(error)
    }
  })
}

const listeners = new Map()
function emit(name, value) {
  for (const listener of listeners.get(name) ?? []) {
    try {
      listener(value)
    } catch (error) {
      console.error(error)
    }
  }
}
let ready
let current = {}
let theme
export const widget = Object.freeze({
  get id() {
    return current.widgetId
  },
  get liveWidgetId() {
    return current.liveWidgetId
  },
  get params() {
    return current.params
  },
  get data() {
    return current.data
  },
  get status() {
    return current.status
  },
  get theme() {
    return theme
  },
  get layout() {
    return current.layout
  },
  get visible() {
    return !!current.active
  },
  ready() {
    ready ??= new Promise((resolve) => {
      window.addEventListener("message", ({ source, data }) => {
        if (source !== parent || data?.version !== 1) return
        if (data.type === "newsnext.widget.theme") {
          theme = data.theme
          emit("theme", theme)
        } else if (data.type === "newsnext.widget.storage") {
          emit("storage", data.keys)
        } else if (data.type === "newsnext.widget.data") {
          const previous = current
          current = data
          if (JSON.stringify(previous.params) !== JSON.stringify(data.params)) emit("params", data.params)
          if (JSON.stringify(previous.layout) !== JSON.stringify(data.layout)) emit("resize", data.layout)
          if (previous.active !== data.active) emit(data.active ? "visible" : "hidden", data.active)
          if (previous.refreshedAt !== data.refreshedAt || previous.status !== data.status || !previous.widgetId) emit("data", widget.data)
        }
        if (current.widgetId && theme !== undefined) resolve(widget)
      })
      for (const type of ["newsnext.widget.ready", "newsnext.widget.theme.ready"])
        parent.postMessage({ type, version: 1 }, "*")
    })
    return ready
  },
  on(name, listener) {
    if (!listeners.has(name)) listeners.set(name, new Set())
    const set = listeners.get(name)
    set.add(listener)
    return () => set.delete(listener)
  },
  refresh: () => invoke("refresh"),
  actions: { execute: (name, input) => invoke("execute", { name, input }) },
  storage: {
    get: key => invoke("get", { key }),
    set: (key, value) => invoke("set", { key, value }),
    delete: key => invoke("delete", { key }),
  },
})
