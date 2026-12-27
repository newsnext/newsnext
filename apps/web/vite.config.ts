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
    {
      name: "newsnext-widget-element",
      apply: "build",
      async buildStart() {
        // The sandbox only serves allowlisted resources. Keep Lit and its bridge
        // in one ESM file, independent of the application's chunk graph.
        const result = await Bun.build({
          entrypoints: [fileURLToPath(new URL("./src/lib/widget/element.js", import.meta.url))],
          target: "browser",
          minify: true,
        })
        this.emitFile({ type: "asset", fileName: "widgets/lit.js", source: await result.outputs[0]!.text() })
      },
    },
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
