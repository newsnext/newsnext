import { RADAR_LAUNCH_MARKER } from "@newsnext/application/radar-launch"

export type RadarRequest = { feedUrl: string } | { marker: HTMLMetaElement }

export function readRadarLaunch(): RadarRequest | undefined {
  if (location.pathname !== "/")
    return

  const params = new URLSearchParams(location.search)
  if (params.has("add_feed")) {
    history.replaceState(history.state, "", "/")
    return { feedUrl: params.get("add_feed") ?? "" }
  }
  if (params.get("radar") === "1") {
    const marker = document.createElement("meta")
    marker.name = RADAR_LAUNCH_MARKER
    document.head.append(marker)
    history.replaceState(history.state, "", "/")
    return { marker }
  }
}
export async function radarRequestBody(request: RadarRequest, signal: AbortSignal): Promise<{ feedUrl: string } | { ticket: string }> {
  if ("feedUrl" in request)
    return request
  const { marker } = request
  if (!marker.content) {
    const waiting = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    waiting.throwIfAborted()
    const ready = Promise.withResolvers<void>()
    const observer = new MutationObserver(() => {
      if (marker.content) ready.resolve()
    })
    const abort = () => ready.reject(waiting.reason)
    waiting.addEventListener("abort", abort, { once: true })
    observer.observe(marker, { attributes: true, attributeFilter: ["content"] })
    try {
      await ready.promise
    } finally {
      observer.disconnect()
      waiting.removeEventListener("abort", abort)
    }
  }
  marker.remove()
  return { ticket: marker.content }
}
