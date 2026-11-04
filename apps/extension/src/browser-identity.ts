import { BROWSER_IDENTITY_META_NAME, parseBrowserIdentityRequest } from "@newsnext/application/browser-identity"
import { browser } from "@wxt-dev/browser"

// Serialized by scripting.executeScript; keep this function self-contained.
export function hasBrowserIdentity(origin: string, challenge: string, markerName: string): boolean {
  return window === window.top && location.origin === origin
    && [...document.getElementsByName(markerName)].some(marker => marker.tagName === "META" && marker.getAttribute("content") === challenge)
}

export async function identifyBrowserPage(input: unknown, signal: AbortSignal): Promise<boolean> {
  const { origin, challenge } = parseBrowserIdentityRequest(input)
  signal.throwIfAborted()
  const tabs = await browser.tabs.query({})
  const results = await Promise.allSettled(tabs
    .filter(tab => tab.id !== undefined && tab.url && new URL(tab.url).origin === origin)
    .map(tab => browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: hasBrowserIdentity,
      args: [origin, challenge, BROWSER_IDENTITY_META_NAME],
    })))
  signal.throwIfAborted()
  return results.some(result => result.status === "fulfilled" && result.value.some(frame => frame.frameId === 0 && frame.result === true))
}
