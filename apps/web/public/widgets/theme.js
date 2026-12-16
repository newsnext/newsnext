/* Injected into every custom Widget document, including manual protocol views. */
// Keep static placeholders out of the first paint while deferred view modules load.
if (document.readyState === "loading") {
  document.documentElement.dataset.newsnextPending = ""
  document.addEventListener("DOMContentLoaded", () => {
    delete document.documentElement.dataset.newsnextPending
  }, { once: true })
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return
  const payload = event.data
  if (payload?.type !== "newsnext.widget.theme" || payload.version !== 1) return
  const theme = payload.theme
  const root = document.documentElement
  const colors = getComputedStyle(root).getPropertyValue("--newsnext-theme-colors").trim().split(/\s+/)
  if (typeof theme !== "string" || !colors.includes(theme)) return
  root.classList.remove(...colors.filter(color => color !== theme))
  root.classList.add(theme)
})
parent.postMessage({ type: "newsnext.widget.theme.ready", version: 1 }, "*")
