import type { PopupRequest } from "@newsnext/application/popup"
import { POPUP_MAX_HEIGHT, POPUP_MIN_HEIGHT, POPUP_REQUEST, POPUP_STATE } from "@newsnext/application/popup"

export function isExtensionPopup(): boolean {
  return location.pathname === "/radar.html" && window.parent !== window
}
export async function popupRequest<T>(request: Omit<PopupRequest, "type">): Promise<T> {
  if (!isExtensionPopup())
    throw new Error("This action requires the browser extension popup")
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    let timer: ReturnType<typeof setTimeout>
    const close = (): void => {
      clearTimeout(timer)
      channel.port1.close()
      channel.port2.close()
    }
    timer = setTimeout(() => {
      close()
      reject(new Error("The extension popup did not respond"))
    }, 120000)
    channel.port1.onmessage = (event: MessageEvent<{
      result?: T
      error?: string
    }>) => {
      close()
      if (event.data.error)
        reject(new Error(event.data.error))
      else
        resolve(event.data.result as T)
    }
    channel.port1.onmessageerror = () => {
      close()
      reject(new Error("Invalid extension popup response"))
    }
    window.parent.postMessage({ ...request, type: POPUP_REQUEST }, "*", [channel.port2])
  })
}
export function observePopupFrame(root: HTMLElement): () => void {
  if (!isExtensionPopup()) {
    return () => {
    }
  }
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
