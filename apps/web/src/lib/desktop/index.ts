import { Desktop } from "../mygo.gen"

declare global {
  interface Window {
    __NEWSNEXT_DESKTOP_HOST__?: boolean
  }
}
export function isDesktop(): boolean {
  return window.__NEWSNEXT_DESKTOP_HOST__ === true
}
let documentId: string | undefined
let connection: ReturnType<typeof Desktop.connect> | undefined
let notification: Promise<void> | undefined
export function connectDesktop(): ReturnType<typeof Desktop.connect> {
  documentId ??= crypto.randomUUID()
  connection ??= Desktop.connect(documentId)
  return connection
}
export function setDesktopLocale(locale: string): Promise<void> {
  return Desktop.setLocale(locale)
}
export function setDesktopAppearance(mode: "light" | "dark" | "system"): Promise<void> {
  return Desktop.setAppearance(mode)
}
export function setDesktopIconColor(color: string, revision: number): Promise<void> {
  return Desktop.setIconColor(color, revision)
}
export function openDesktopSettings(tab = "general"): Promise<void> {
  return Desktop.openSettings(tab)
}
export function openDesktopExternal(url: string): Promise<void> {
  return Desktop.openExternal(url)
}
export function openDesktopPeek(url: string): Promise<void> {
  return Desktop.openPeek(url)
}
export function isDesktopStarting(): boolean {
  return isDesktop() && !notification
}
export function notifyDesktopRendered(error?: string): Promise<void> {
  if (!isDesktop())
    return Promise.resolve()
  notification ??= (async () => {
    await connectDesktop()
    await Desktop.rendered(documentId!, error ?? "")
  })()
  return notification
}
