export const daemonEvents = new EventTarget()
let token = ""
let eventsConnected = false
export function setDaemonToken(value: string): void {
  token = value
}
export async function daemonFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${token}`)
  headers.set("X-NewsNext-Client", "web")
  return fetch(path, { ...init, headers })
}
export async function daemonCall<T = unknown>(method: string, params: unknown = {}, signal?: AbortSignal): Promise<T> {
  const response = await daemonFetch("/api/rpc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, params }), signal })
  if (response.status === 401) {
    sessionStorage.removeItem("newsnext-session")
    window.location.reload()
    throw new Error("Sign in to NewsNext")
  }
  const frame = await response.json() as {
    result: T
    error?: {
      message: string
      code?: string
      loginUrl?: string
    }
  }
  if (!response.ok || frame.error)
    throw Object.assign(new Error(frame.error?.message ?? `HTTP ${response.status}`), { code: frame.error?.code, loginUrl: frame.error?.loginUrl })
  return frame.result
}
export function connectDaemonEvents(): void {
  if (eventsConnected)
    return
  eventsConnected = true
  const controller = new AbortController()
  const run = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      try {
        const response = await daemonFetch("/api/events", { signal: controller.signal })
        if (!response.ok || !response.body)
          throw new Error("Daemon event connection failed")
        daemonEvents.dispatchEvent(new Event("reconnected"))
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read()
          if (done)
            break
          buffer += decoder.decode(value, { stream: true })
          let boundary: number
          while (buffer.includes("\n\n")) {
            boundary = buffer.indexOf("\n\n")
            const message = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            if (!message.startsWith("data: "))
              continue
            const event = JSON.parse(message.slice(6)) as {
              name: string
              payload: unknown
            }
            daemonEvents.dispatchEvent(new CustomEvent(event.name, { detail: event.payload }))
          }
        }
      } catch (error) {
        if (!controller.signal.aborted)
          console.error(error)
      }
      if (!controller.signal.aborted) {
        daemonEvents.dispatchEvent(new Event("disconnected"))
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
  }
  void run()
  window.addEventListener("pagehide", () => {
    controller.abort()
    eventsConnected = false
    window.addEventListener("pageshow", connectDaemonEvents, { once: true })
  }, { once: true })
}
