import type { ProxyOptions } from "vite"
import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import Icons from "unplugin-icons/vite"
import { defineConfig } from "vite"
import { developmentEndpoint } from "../daemon/scripts/dev-endpoint.ts"
import { rpcCall } from "../daemon/src/ipc.ts"

const endpoint = developmentEndpoint()
let daemonOrigin: string | undefined
let checkedAt = 0
let checking: Promise<string> | undefined

async function resolveDaemonOrigin(): Promise<string> {
  if (daemonOrigin && Date.now() - checkedAt <= 1000) return daemonOrigin
  checking ??= (async () => {
    const deadline = Date.now() + 10000
    while (true) {
      try {
        const settings = await rpcCall(endpoint, "app.webAccess", {}, 1000) as { localAddress: string }
        daemonOrigin = new URL(settings.localAddress).origin
        checkedAt = Date.now()
        return daemonOrigin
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

export default defineConfig({
  plugins: [tailwindcss(), react(), Icons({ compiler: "jsx", jsx: "react" }), {
    name: "newsnext-dev-server",
    configureServer(server) {
      server.middlewares.use("/__newsnext_dev", (_request, response) => {
        response.setHeader("Content-Type", "application/json")
        response.end(JSON.stringify({ app: "newsnext-app", endpoint }))
      })
    },
  }],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 3012,
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/insights"].map(path => [path, {
      target: "http://127.0.0.1",
      changeOrigin: true,
      configure(_proxy, options) {
        // Vite passes a copied options object to bypass; update the proxy's original.
        options.bypass = async (request) => {
          const origin = await resolveDaemonOrigin()
          options.target = origin
          request.headers.origin = origin
        }
      },
    } satisfies ProxyOptions])),
  },
  build: { rolldownOptions: { input: { app: "index.html", radar: "radar.html" } } },
})
