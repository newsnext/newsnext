import type { WebAccessSettings } from "@newsnext/application/web-settings"
import type { ProxyOptions } from "vite"
import { isIP } from "node:net"
import { rpcCall } from "../../daemon/src/ipc.ts"
import { isLocalWebRequest } from "../../daemon/src/web-access.ts"

type Backend = Pick<WebAccessSettings, "localAddress" | "enabled" | "lanAccess">
interface ProxyRequest { host?: string, origin?: string, remoteAddress?: string, path: string }

function forbidden(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 403 })
}

/** Preserve the requested host so LAN traffic still requires the daemon's password. */
export function developmentProxyHeaders(backend: Backend, request: ProxyRequest): { target: string, host: string, origin: string } {
  if (!request.remoteAddress) forbidden("Missing development connection peer")
  const incoming = new URL(`http://${request.host ?? ""}`)
  if (incoming.username || incoming.password || incoming.pathname !== "/" || incoming.search || incoming.hash
    || (!isIP(incoming.hostname.replace(/^\[|\]$/g, "")) && incoming.hostname !== "localhost")) {
    forbidden("Invalid development Host")
  }
  const local = isLocalWebRequest(request.remoteAddress, incoming.host)
  if (!local && isLocalWebRequest("127.0.0.1", incoming.host)) forbidden("Loopback Host requires a local connection")
  if (!local && (!backend.enabled || !backend.lanAccess)) forbidden("Enable LAN Web access in NewsNext to use the development UI from another device")
  if (request.path.startsWith("/api/") && request.origin && request.origin !== incoming.origin) forbidden("Origin rejected")
  const target = new URL(backend.localAddress)
  incoming.port = target.port
  return { target: target.origin, host: incoming.host, origin: incoming.origin }
}

export function developmentProxy(endpoint: string): Record<string, ProxyOptions> {
  let checking: Promise<Backend> | undefined
  const resolveBackend = (): Promise<Backend> => {
    // Share concurrent discovery without caching access settings or a retired port.
    checking ??= (async () => {
      const deadline = Date.now() + 10000
      while (true) {
        try {
          return await rpcCall(endpoint, "app.webAccess", {}, 1000) as Backend
        } catch (error) {
          if (Date.now() >= deadline) throw new Error("Development daemon unavailable; run bun run dev or bun run dev:daemon", { cause: error })
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      }
    })().finally(() => {
      checking = undefined
    })
    return checking
  }

  return Object.fromEntries(["/api", "/insights"].map(path => [path, {
    target: "http://127.0.0.1",
    changeOrigin: false,
    configure(_proxy, options) {
      // Vite copies bypass options; update the proxy's original target.
      options.bypass = async (request, response) => {
        try {
          const headers = developmentProxyHeaders(await resolveBackend(), {
            host: request.headers.host,
            origin: request.headers.origin,
            remoteAddress: request.socket.remoteAddress,
            path: request.url ?? "/",
          })
          options.target = headers.target
          request.headers.host = headers.host
          request.headers.origin = headers.origin
        } catch (error) {
          if (!response) return false
          const { message, statusCode = 503 } = error as Error & { statusCode?: number }
          response.writeHead(statusCode, { "Content-Type": "application/json", "Cache-Control": "no-store" })
          response.end(JSON.stringify({ error: { message } }))
          return request.url ?? "/"
        }
      }
    },
  } satisfies ProxyOptions]))
}
