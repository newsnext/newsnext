import type { DesktopNavigationRequest } from "../mygo.gen.ts"
import { Desktop, events } from "../mygo.gen.ts"
import { isDesktop } from "./index"

const errors = new EventTarget()
let pendingError = false

function reportRouteError(error: unknown): void {
  console.error(error)
  pendingError = true
  errors.dispatchEvent(new Event("error"))
}

export function subscribeToDesktopRouteErrors(notify: () => void): () => void {
  const receive = () => {
    pendingError = false
    notify()
  }
  errors.addEventListener("error", receive)
  if (pendingError)
    receive()
  return () => errors.removeEventListener("error", receive)
}

export async function subscribeToDesktopRoutes(navigate: (href: string) => Promise<unknown>): Promise<() => void> {
  if (!isDesktop())
    return () => {}
  let active = true
  let revision = 0
  let pending = Promise.resolve()
  const receive = (request: DesktopNavigationRequest): Promise<void> => {
    if (!active || !request.href || request.revision <= revision)
      return pending
    revision = request.revision
    pending = navigate(request.href).then(() => {
      if (active && revision === request.revision)
        return Desktop.acknowledgeNavigation(request.revision)
    }).catch((error) => {
      if (active && revision === request.revision)
        reportRouteError(error)
    })
    return pending
  }
  const off = events.desktopNavigationRequested.on(receive)
  await Desktop.getNavigation().then(receive).catch((error) => {
    if (active && revision === 0)
      reportRouteError(error)
  })
  return () => {
    active = false
    off()
  }
}
