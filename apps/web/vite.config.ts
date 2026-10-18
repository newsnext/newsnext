import type { ProxyOptions } from "vite"
import process from "node:process"
import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import Icons from "unplugin-icons/vite"
import { defineConfig } from "vite"

const daemonOrigin = `http://127.0.0.1:${process.env.NEWSNEXT_WEB_PORT ?? "7332"}`

export default defineConfig({
  plugins: [tailwindcss(), react(), Icons({ compiler: "jsx", jsx: "react" })],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 3012,
    proxy: Object.fromEntries(["/api", "/insights"].map(path => [path, {
      target: daemonOrigin,
      changeOrigin: true,
      configure(proxy) {
        proxy.on("proxyReq", request => request.setHeader("Origin", daemonOrigin))
      },
    } satisfies ProxyOptions])),
  },
  build: { rolldownOptions: { input: { app: "index.html", radar: "radar.html" } } },
})
