import type { ProxyOptions } from "vite"
import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import Icons from "unplugin-icons/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [tailwindcss(), react(), Icons({ compiler: "jsx", jsx: "react" })],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 3012,
    proxy: Object.fromEntries(["/api", "/insights", "/views"].map(path => [path, {
      target: "http://127.0.0.1:7331",
      changeOrigin: true,
      configure(proxy) {
        proxy.on("proxyReq", request => request.setHeader("Origin", "http://127.0.0.1:7331"))
      },
    } satisfies ProxyOptions])),
  },
  build: { rolldownOptions: { input: { app: "index.html", radar: "radar.html" } } },
})
