import { existsSync, statSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vitest/config"

const rootDir = process.cwd()
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@newsnext\/sdk\/source$/, replacement: path.resolve(rootDir, "packages/sdk/src/source/index.ts") },
    ],
  },
  plugins: [
    solid({ dev: true, refresh: false, ssr: false }),
    {
      name: "newsnext:workspace-local-alias",
      enforce: "pre",
      resolveId(source, importer) {
        if (!source.startsWith("@/") || !importer) {
          return null
        }

        const normalizedImporter = importer.split(path.sep).join("/")
        if (!normalizedImporter.includes("/apps/web/")) {
          return null
        }

        const resolved = path.resolve(rootDir, "apps/web/src", source.slice(2))
        return resolveExistingModule(resolved)
      },
    },
  ],
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", globalSetup: ["./scripts/setup-feed-tests.ts"], setupFiles: ["./scripts/setup-script-host.ts"], environment: "node", include: ["apps/**/*.{test,spec}.{ts,tsx}", "packages/**/*.{test,spec}.{ts,tsx}"], exclude: ["**/*.dom.test.tsx", "apps/web/src/store/daemon-state.test.ts", "**/node_modules/**", "**/.*/**", "**/artifacts/**", "**/dist*/**", "apps/cli/**", "apps/daemon/**", "apps/*/build/**"] } },
      { extends: true, test: { name: "dom", environment: "happy-dom", include: ["**/*.dom.test.tsx", "apps/web/src/store/daemon-state.test.ts"], server: { deps: { inline: [/@solid-primitives\//, /@newsnext[+/]primitives/, /@solidjs[+/]signals/, /@tanstack[+/]solid-(query|router)/] } } } },
    ],
    globals: true,
    exclude: [
      "**/node_modules/**",
      "**/.*/**",
      "**/artifacts/**",
      "**/dist-hosted/**",
      "**/dist/**",
      "apps/cli/**",
      "apps/daemon/**",
      "apps/*/build/**",
    ],
  },
})

function resolveExistingModule(resolved: string): string {
  const candidates = [
    path.join(resolved, "index.ts"),
    path.join(resolved, "index.tsx"),
    `${resolved}.ts`,
    `${resolved}.tsx`,
    resolved,
  ]

  return candidates.find(isFile) ?? resolved
}

function isFile(candidate: string): boolean {
  return existsSync(candidate) && statSync(candidate).isFile()
}
