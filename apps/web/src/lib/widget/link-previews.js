import { html } from "lit"

// Only Widgets rendering preview links need this index. Keep references local
// to the displayed JSON tree, even when two articles have the same URL.
const snapshots = new WeakMap()

function itemPath(data, entry) {
  if (!data || typeof data !== "object") return
  let paths = snapshots.get(data)
  if (!paths) {
    paths = new WeakMap()
    const path = []
    const visit = (node) => {
      if (!node || typeof node !== "object" || path.length > 64) return
      if (typeof node.url === "string" || typeof node.value?.url === "string")
        paths.set(node, path.slice())
      for (const key in node) {
        if (!Object.hasOwn(node, key) || typeof node[key] !== "object") continue
        path.push(key)
        visit(node[key])
        path.pop()
      }
    }
    visit(data)
    snapshots.set(data, paths)
  }
  return paths.get(entry)
}

export function previewLink(frame, entry, label) {
  const item = entry?.value ?? entry
  const url = URL.parse(item?.url)
  if (!url || !["http:", "https:"].includes(url.protocol) || url.href.length > 8192)
    throw new TypeError("Widget preview requires a bounded HTTP(S) item URL")
  const title = Array.isArray(item.title) ? item.title.map(part => typeof part === "string" ? part : part?.name).join(" ") : item.title
  const path = itemPath(frame?.data, entry)
  const ref = path && { path, revision: frame.refreshedAt ?? 0 }
  return html`<a href=${url.href} target="_blank" rel="noopener noreferrer" .newsnextPreview=${ref}>${label ?? title}</a>`
}

export function bindLinkPreviews(root, signal) {
  let current = null
  let engaged = false
  const post = message => parent.postMessage({ type: "newsnext.widget.preview", version: 1, ...message }, "*")
  const anchorFor = target => target instanceof Element ? target.closest("a") : null
  const enter = (event) => {
    if (event.pointerType === "touch") return
    const anchor = anchorFor(event.target)
    if (!anchor?.newsnextPreview) {
      if (engaged) post({ action: "leave" })
      return
    }
    if (!root.contains(anchor) || anchor.contains(event.relatedTarget)) return
    if (anchor.protocol !== "https:" && anchor.protocol !== "http:") return
    const { path, revision } = anchor.newsnextPreview
    const rect = anchor.getBoundingClientRect()
    current = anchor
    engaged = true
    post({ action: "enter", path, revision, url: anchor.href, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } })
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
