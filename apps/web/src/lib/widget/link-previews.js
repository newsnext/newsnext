import { html } from "lit"

/** Standard preview link; entry is a { value: NewsItem, metadata?, feedId? } envelope. */
export function previewLink(query, index, entry, label) {
  if (typeof query !== "string" || !query.trim() || query.length > 128
    || !Number.isInteger(index) || index < 0 || index >= 10000) {
    throw new TypeError("Invalid Widget preview reference")
  }
  const item = entry?.value
  const url = new URL(item?.url)
  if (!["http:", "https:"].includes(url.protocol) || url.href.length > 8192) throw new TypeError("Widget preview requires a bounded HTTP(S) item URL")
  const title = label ?? (item.title ?? []).map(part => typeof part === "string" ? part : part.name).join(" ")
  return html`<a href=${url.href} target="_blank" rel="noopener noreferrer" data-newsnext-preview="${query}:${index}">${title}</a>`
}

/** Opt-in anchors address the current data snapshot with data-newsnext-preview="query:index". */
export function bindLinkPreviews(root, getRevision, signal) {
  let current = null
  let engaged = false
  const post = message => parent.postMessage({ type: "newsnext.widget.preview", version: 1, ...message }, "*")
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
  root.addEventListener("pointerover", enter, { signal })
  root.addEventListener("pointerout", leave, { signal })
  root.addEventListener("focusin", enter, { signal })
  root.addEventListener("focusout", leave, { signal })
  root.addEventListener("keydown", keydown, { signal })
  // Clicking the host preview blurs the frame before the host receives the click.
  window.addEventListener("pagehide", dismiss, { signal })
  window.addEventListener("scroll", dismiss, { capture: true, signal })
  return dismiss
}
