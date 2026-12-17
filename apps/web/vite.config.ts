import process from "node:process"
import { fileURLToPath, URL } from "node:url"
import { newsnextUi } from "@newsnext/ui/vite"
import solid from "@solidjs/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
import { hostedPwa } from "./scripts/hosted-pwa.ts"
import { precompressAssets } from "./scripts/precompress.ts"
import { preloadApp } from "./scripts/preload-app.ts"

export default defineConfig(({ mode }) => ({
  server: { host: "localhost", port: 7333, strictPort: true },
  plugins: [
    newsnextUi(),
    tailwindcss(),
    solid({ performanceTracks: process.env.NEWSNEXT_UI_PERFORMANCE_TRACKS === "1" }),
    mode !== "playground" && preloadApp(mode),
    mode === "hosted" && hostedPwa(),
    precompressAssets(),
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    rolldownOptions: {
      input: (mode === "playground" ? ["playground.html"] : mode === "hosted" ? ["index.html"] : ["index.html", "radar.html"])
        .map(file => fileURLToPath(new URL(file, import.meta.url))),
    },
  },
}))
