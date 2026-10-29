import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import Icons from "unplugin-icons/vite"
import { defineConfig } from "vite"
import { developmentEndpoint } from "../daemon/scripts/dev-endpoint.ts"
import { developmentProxy } from "./dev/daemon-proxy.ts"

const endpoint = developmentEndpoint()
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
    host: "0.0.0.0",
    port: 3012,
    strictPort: true,
    proxy: developmentProxy(endpoint),
  },
  build: { rolldownOptions: { input: { app: "index.html", radar: "radar.html" } } },
})
