type UpdateState =
  | { status: "idle" | "successful", version?: never }
  | { status: "ready" | "deferred", version: string }
export type UpdateStatus = UpdateState["status"]
type Listener = (status: UpdateStatus) => void

const reloadKey = "newsnext-pwa-reload"
let state: UpdateState = { status: "idle" }
const listeners = new Set<Listener>()

function publish(next: UpdateState) {
  state = next
  for (const listener of listeners) listener(next.status)
}

export function subscribeUpdate(listener: Listener) {
  listeners.add(listener)
  listener(state.status)
  return () => {
    listeners.delete(listener)
  }
}

export function refreshPage() {
  if (!state.version) return
  sessionStorage.setItem(reloadKey, state.version)
  location.reload()
}

export function dismissUpdate() {
  publish(state.version ? { status: "deferred", version: state.version } : { status: "idle" })
}

export function registerPwa() {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return
  const page = document.querySelector<HTMLMetaElement>("meta[name=newsnext-version]")?.content
  if (!page) return
  watchUpdates(page)
  void navigator.serviceWorker.register("/sw.js").catch(error => console.warn("Service worker registration failed", error))
}

export function watchUpdates(page: string) {
  const workers = navigator.serviceWorker
  const expected = sessionStorage.getItem(reloadKey)
  sessionStorage.removeItem(reloadKey)
  publish({ status: expected === page ? "successful" : "idle" })

  workers.addEventListener("message", (event) => {
    const { type, version } = event.data ?? {}
    const worker = workers.controller
    if (!worker || event.source !== worker || type !== "newsnext-version" || typeof version !== "string" || !version) return

    // The worker broadcasts from its activate handler, before its final state change.
    const activated = () => {
      if (workers.controller !== worker || worker.state !== "activated") return
      if (version === page) {
        if (state.version) publish({ status: "idle" })
      } else if (version !== state.version) {
        publish({ status: "ready", version })
      }
    }
    if (worker.state === "activating") worker.addEventListener("statechange", activated, { once: true })
    else activated()
  })
}
