import { RADAR_LAUNCH_MARKER } from "@newsnext/application/radar-launch"
import { browser } from "@wxt-dev/browser"

// Serialized by scripting.executeScript and run in the extension's isolated world.
function deliverRadarTicket(origin: string, markerName: string, ticket: string): boolean {
  if (window !== window.top || location.origin !== origin)
    return false
  const marker = document.querySelector<HTMLMetaElement>(`meta[name="${markerName}"]`)
  if (!marker || marker.content)
    return false
  marker.content = ticket
  return true
}

export async function openRadarTab(launch: unknown): Promise<void> {
  const { url, ticket } = (launch ?? {}) as { url?: string, ticket?: string }
  if (typeof url !== "string" || typeof ticket !== "string" || !/^[\w-]{43}$/.test(ticket))
    throw new Error("Invalid Radar launch response")
  const page = new URL(url)
  if (page.protocol !== "http:" || page.hostname !== "127.0.0.1" || page.username || page.password || page.pathname !== "/" || page.search !== "?radar=1" || page.hash)
    throw new Error("Invalid Radar address")
  const { id } = await browser.tabs.create({ url: page.href })
  if (id === undefined)
    throw new Error("Could not open the Radar tab")
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const tab = await browser.tabs.get(id)
    if (tab.status === "complete") {
      if (!tab.url || new URL(tab.url).origin !== page.origin)
        throw new Error("The Radar tab navigated away")
      const result = await browser.scripting.executeScript({
        target: { tabId: id },
        func: deliverRadarTicket,
        args: [page.origin, RADAR_LAUNCH_MARKER, ticket],
      })
      if (result.some(frame => frame.frameId === 0 && frame.result === true))
        return
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error("The Radar tab did not finish loading")
}
