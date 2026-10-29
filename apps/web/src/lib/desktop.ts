import type { DesktopConnection } from "@newsnext/application/transport"

declare global {
  interface Window {
    __NEWSNEXT_DESKTOP__?: Promise<DesktopConnection>
  }
}

export function isDesktop(): boolean {
  return (location.protocol === "views:" && location.hostname === "web")
    || window.__NEWSNEXT_DESKTOP__ !== undefined
}

let notification: Promise<void> | undefined

export function isDesktopStarting(): boolean {
  return isDesktop() && !notification
}

export function notifyDesktopRendered(error?: string): Promise<void> {
  if (!isDesktop()) return Promise.resolve()
  notification ??= (async () => {
    const connection = await window.__NEWSNEXT_DESKTOP__
    if (!connection) throw new Error("Desktop connection is unavailable")
    await connection.rendered(error)
  })()
  return notification
}
