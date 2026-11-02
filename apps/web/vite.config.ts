import process from "node:process"
import { fileURLToPath, URL } from "node:url"
import { developmentEndpoint } from "@newsnext/daemon/development"
import solid from "@solidjs/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
import { developmentProxy } from "./dev/daemon-proxy.ts"
import { precompressAssets } from "./scripts/precompress.ts"

const endpoint = developmentEndpoint()

export default defineConfig({
  plugins: [tailwindcss(), solid({ performanceTracks: process.env.NEWSNEXT_UI_PERFORMANCE_TRACKS === "1" }), precompressAssets(), {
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
