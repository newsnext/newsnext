import { basename } from "node:path"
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
        // The app imports Lit normally. Inside a sandbox all optional entrypoints
        // share the runtime and element registry of the host's lit.js.
        const entries = ["lit.js", "ui.js", "state.js", "word-cloud.ts", "line-chart.ts"].map(name => fileURLToPath(new URL(`./src/lib/widget/${name}`, import.meta.url)))
        const optional = new Set(entries.slice(1))
        const result = await Bun.build({
          entrypoints: entries,
          plugins: [{
            name: "shared-widget-runtime",
            setup(build) {
              build.onResolve({ filter: /^(lit|\.\/lit\.js)$/ }, ({ importer }) => {
                if (optional.has(importer)) return { path: "./lit.js", external: true }
              })
            },
          }],
          target: "browser",
          minify: true,
        })
        for (const file of result.outputs)
          this.emitFile({ type: "asset", fileName: `widgets/${basename(file.path)}`, source: await file.text() })
      },
    },
    precompressAssets(),
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    rolldownOptions: {
      // The Hosted route tree omits this dynamic import. Skip its orphan chunk in the offline cache.
      external: mode === "hosted" ? ["@/pages/widget-preview"] : [],
      input: (mode === "playground" ? ["playground.html"] : mode === "hosted" ? ["index.html"] : ["index.html", "radar.html"])
        .map(file => fileURLToPath(new URL(file, import.meta.url))),
    },
  },
}))
