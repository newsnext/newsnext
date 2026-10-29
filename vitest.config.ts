import { existsSync, statSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { defineConfig } from "vitest/config"

const rootDir = process.cwd()
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@newsnext\/sdk\/source$/, replacement: path.resolve(rootDir, "packages/sdk/src/source/index.ts") },
    ],
  },
  plugins: [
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
    globals: true,
    include: ["apps/**/*.{test,spec}.{ts,tsx}", "packages/**/*.{test,spec}.{ts,tsx}"],
    exclude: [
      "**/node_modules/**",
      "**/.*/**",
      "**/artifacts/**",
      "**/dist-hosted/**",
      "**/dist/**",
      "apps/cli/**",
      "apps/daemon/**",
      "**/build/**",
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
