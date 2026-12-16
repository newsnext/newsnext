import { defaultWebPort } from "@newsnext/internal-contracts/environment"
import { isHosted } from "./runtime"

const storageKey = "newsnext-backend"

export function initialBackend() {
  const selected = isHosted ? localStorage.getItem(storageKey) : location.origin
  return {
    address: selected ?? `http://localhost:${defaultWebPort(import.meta.env.PROD)}`,
    autoConnect: !!selected && !new URLSearchParams(location.search).has("connect"),
  }
}

export function saveBackend(address: string): void {
  localStorage.setItem(storageKey, address)
}

export function normalizeBackend(value: string): string {
  const url = new URL(value.trim())
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("Enter an HTTP or HTTPS server address without a path or credentials")
  return url.origin
}

export function selectDaemonBackend(): void {
  location.assign("/?connect=1")
}

export function changeBackendPort(origin: string, port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return
  if (origin === location.origin) {
    const page = new URL(location.href)
    page.port = String(port)
    location.replace(page.href)
    return
  }
  const next = new URL(origin)
  next.port = String(port)
  saveBackend(next.origin)
  location.reload()
}
