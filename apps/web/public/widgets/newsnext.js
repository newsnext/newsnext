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

/** Opt-in anchors use data-newsnext-preview="original item title". */
export function bindLinkPreviews(root) {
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
    const title = (anchor.getAttribute("data-newsnext-preview") || anchor.title || anchor.textContent || "").trim()
    if (!title) return
    const rect = anchor.getBoundingClientRect()
    current = anchor
    engaged = true
    post({ action: "enter", url: url.href, title: title.slice(0, 2048), rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } })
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
  window.addEventListener("blur", dismiss)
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
      window.removeEventListener("blur", dismiss)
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
 *   { root, width, height, span: { w, h, exact }, status, stale, queries,
 *     params, reportStatus }
 *
 * With `fill: true` the runtime owns sizing: it grows html/body/root to the
 * card's content panel, calibrates the shell chrome from the first measured
 * card, and reports the exact panel height of any span to the host before it
 * resizes, so the content always matches the card without scrolling.
 */
export function createView({ widgetId, root, fill = false, render }) {
  const linkPreviews = bindLinkPreviews(root)
  let span = null
  let chrome = GRID.defaultChrome
  let chromeKnown = false
  let laidOutHeight = 0
  let laidOutWidth = 0
  let latest = null

  if (fill) {
    document.documentElement.style.height = "100%"
    document.body.style.height = "100%"
  }

  const reportStatus = message =>
    parent.postMessage({ type: "newsnext.widget.status", version: PROTOCOL_VERSION, message }, "*")

  function panelHeight(units) {
    return units * GRID.unitHeight + (units - 1) * GRID.gutter - chrome
  }

  // The root is pinned to an exact pixel height only once the span is exact
  // and the chrome is calibrated; before that it stays fluid (100%) so a
  // transient near-empty measurement can never freeze the layout.
  const pinned = () => fill && Boolean(span?.exact && chromeKnown)

  function desiredHeight() {
    return pinned() ? panelHeight(span.h) : root.clientHeight
  }

  // Reporting 0 keeps the iframe fluid (100% of the panel). Estimated spans
  // always stay fluid: the fluid iframe already matches the panel exactly,
  // and a pinned measurement would go stale on resize. Exact spans calibrate
  // the shell chrome while fluid — the only moment a measured height is the
  // exact panel height of the current span — and report the computed panel
  // height once calibrated. Implausible measurements (mount transients, a
  // resize message that arrived before the panel settled) defer calibration
  // by reporting 0. Filling panels are never shorter than one grid unit.
  function reportSize() {
    let height = Math.ceil(desiredHeight())
    if (fill && !span?.exact) {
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

  function resolveSpan(layout, width, height) {
    if (layout && Number.isFinite(layout.width) && Number.isFinite(layout.height)) {
      return { w: Math.max(2, Math.round(layout.width)), h: Math.max(1, Math.round(layout.height)), exact: true }
    }
    // Estimated from the measured panel for hosts that do not send the layout
    // field, using the midpoints between neighboring spans.
    const w = width < 486 ? 2 : width < 698 ? 3 : 4
    const h = height < 319 ? 1 : height < 581 ? 2 : 3
    return { w, h, exact: false }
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
      status: latest?.status ?? "loading",
      stale: latest?.stale ?? false,
      queries: latest?.queries ?? {},
      params: latest?.params ?? {},
      reportStatus,
    })
    reportSize()
  }

  function handle(payload) {
    span = resolveSpan(payload.layout, root.clientWidth, root.clientHeight)
    latest = payload
    draw()
  }

  new ResizeObserver(() => {
    reportSize()
    if (!latest || latest.status !== "ready" || !span) return
    if (!span.exact) {
      const next = resolveSpan(null, root.clientWidth, root.clientHeight)
      if (next.w !== span.w || next.h !== span.h) {
        span = next
        draw()
      }
      return
    }
    const widthMoved = Math.abs(root.clientWidth - laidOutWidth) >= 2
    const heightSettled = Math.abs(root.clientHeight - laidOutHeight) >= 8
    if (widthMoved || heightSettled) draw()
  }).observe(root)

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return
    const data = event.data
    if (!data || data.type !== "newsnext.widget.data" || data.version !== PROTOCOL_VERSION) return
    if (widgetId && data.widgetId && data.widgetId !== widgetId) return
    handle(data)
  })

  parent.postMessage({ type: "newsnext.widget.ready", version: PROTOCOL_VERSION }, "*")
}
