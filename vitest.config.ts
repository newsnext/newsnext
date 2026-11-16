import { fileURLToPath } from "node:url"
import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vitest/config"

const exclude = [
  "**/node_modules/**",
  "**/.*/**",
  "**/artifacts/**",
  "**/dist*/**",
  "scripts/cli/test/**",
  "apps/*/build/**",
]

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)) },
  },
  plugins: [solid({ dev: true, refresh: false, ssr: false })],
  test: {
    environment: "node",
    globals: true,
    exclude,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          globalSetup: ["./scripts/setup-feed-tests.ts"],
          setupFiles: ["./scripts/setup-script-host.ts"],
          include: ["{apps,packages,scripts}/**/*.{test,spec}.{ts,tsx}"],
          exclude: [...exclude, "**/*.dom.test.tsx", "apps/web/src/store/daemon-state.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "happy-dom",
          include: ["**/*.dom.test.tsx", "apps/web/src/store/daemon-state.test.ts"],
          server: { deps: { inline: [/@solid-primitives\//, /@newsnext[+/]primitives/, /@solidjs[+/]signals/, /@tanstack[+/]solid-(query|router)/] } },
        },
      },
    ],
  },
})
