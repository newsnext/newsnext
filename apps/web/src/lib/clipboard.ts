/** Support LAN HTTP pages and native WebViews without the Clipboard API. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fall back when the host denies Clipboard API access.
    }
  }
  const previousFocus = document.activeElement
  const field = document.createElement("textarea")
  field.value = text
  field.readOnly = true
  field.tabIndex = -1
  field.setAttribute("aria-hidden", "true")
  Object.assign(field.style, { position: "fixed", top: "0", left: "0", opacity: "0" })
  document.body.append(field)
  try {
    field.focus({ preventScroll: true })
    field.select()
    // LAN HTTP cannot use the secure-context Clipboard API; retain this fallback.
    if (!document.execCommand("copy"))
      throw new Error("Copy failed")
  } finally {
    field.remove()
    if (previousFocus instanceof HTMLElement)
      previousFocus.focus({ preventScroll: true })
  }
}
