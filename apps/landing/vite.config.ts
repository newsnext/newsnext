import { cloudflare } from "@cloudflare/vite-plugin"
import solid from "@solidjs/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/solid-start/plugin/vite"
import { defineConfig } from "vite"
import workerConfig from "./cloudflare/cloudflare.config.ts"

export default defineConfig(({ command, isPreview }) => ({
  plugins: [
    tailwindcss(),
    // Miniflare requires Undici APIs that Bun's development runtime lacks.
    (command === "build" || isPreview) && cloudflare({ config: defaults => ({ ...defaults, ...workerConfig }) }),
    tanstackStart({ router: { routeTreeFileHeader: ["// @ts-nocheck", "// noinspection JSUnusedGlobalSymbols"] } }),
    solid(),
  ],
}))
