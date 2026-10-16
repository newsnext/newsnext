import type { PopupRequest } from "@newsnext/application/popup"
import { POPUP_MAX_HEIGHT, POPUP_MIN_HEIGHT, POPUP_REQUEST, POPUP_STATE } from "@newsnext/application/popup"

export function isExtensionPopup(): boolean {
  return location.pathname === "/radar.html" && window.parent !== window
}
export async function popupRequest<T>(request: Omit<Extract<PopupRequest, {
  action: "app.open"
}>, "type"> | Omit<Extract<PopupRequest, {
  action: "permissions.request" | "permissions.contains"
}>, "type">): Promise<T> {
  if (!isExtensionPopup())
    throw new Error("This action requires the browser extension popup")
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    let timer: ReturnType<typeof setTimeout>
    const close = (): void => {
      clearTimeout(timer)
      port1.close()
      port2.close()
    }
    timer = setTimeout(() => {
      close()
      reject(new Error("The extension popup did not respond"))
    }, 120000)
    port1.onmessage = ({ data }: MessageEvent<{
      result?: T
      error?: string
    }>) => {
      close()
      if (data.error)
        reject(new Error(data.error))
      else
        resolve(data.result as T)
    }
    port1.onmessageerror = () => {
      close()
      reject(new Error("Invalid extension popup response"))
    }
    window.parent.postMessage({ ...request, type: POPUP_REQUEST }, "*", [port2])
  })
}
export function observePopupFrame(root: HTMLElement): () => void {
  if (!isExtensionPopup())
    return () => { }
  const report = (): void => {
    window.parent.postMessage({ type: POPUP_STATE, height: Math.min(POPUP_MAX_HEIGHT, Math.max(POPUP_MIN_HEIGHT, Math.ceil(root.getBoundingClientRect().height))), dark: document.documentElement.classList.contains("dark") }, "*")
  }
  const size = new ResizeObserver(report)
  const theme = new MutationObserver(report)
  size.observe(root)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  report()
  return () => {
    size.disconnect()
    theme.disconnect()
  }
}
