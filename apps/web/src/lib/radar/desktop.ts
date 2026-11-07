import type { DesktopRadarRequest } from "@/lib/mygo.gen"
import { isDesktop } from "@/lib/desktop/index"
import { Desktop, events } from "@/lib/mygo.gen"

export function subscribeToRadarRequests(receive: (request: DesktopRadarRequest) => void): () => void {
  if (!isDesktop()) return () => {}
  let active = true
  let revision = 0
  const update = (request: DesktopRadarRequest): void => {
    if (!active || request.revision <= revision) return
    revision = request.revision
    if (request.connection) receive(request)
  }
  const off = events.desktopRadarRequested.on(update)
  void Desktop.getRadar().then(update).catch((error) => {
    if (active && revision === 0) console.error(error)
  })
  return () => {
    active = false
    off()
  }
}
