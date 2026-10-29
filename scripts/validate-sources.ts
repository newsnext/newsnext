import { readdir } from "node:fs/promises"
import { basename, extname, join, resolve } from "node:path"
import process from "node:process"
import * as feedHelpers from "@newsnext/sdk/source"
import { resolveSource } from "@newsnext/source-engine/source"
import { defaultConfigRoot } from "../apps/daemon/src/config.ts"

const rootDir = resolve(process.argv[2] ?? process.env.NEWSNEXT_SOURCES_PATH ?? join(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(), "sources"))

// Source modules use the SDK supplied by this host, without a package install.
Bun.plugin({
  name: "source-sdk",
  setup(build) {
    build.module("@newsnext/sdk/source", () => ({ exports: feedHelpers, loader: "object" }))
  },
})
const ID_PATTERN = /^[\w-]+$/
const TEST_FILE_REGEX = /\.(?:test|spec)\.[cm]?js$/

async function validate(): Promise<void> {
  let feedCount = 0
  const sources = new Set<string>()
  const entries = await readdir(rootDir, { withFileTypes: true })
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    if (entry.name.startsWith(".") || TEST_FILE_REGEX.test(entry.name)) continue
    let path = entry.name
    let id = entry.name
    if (entry.isDirectory()) {
      const modules: string[] = []
      for (const name of ["index.js", "index.mjs"]) {
        if (await Bun.file(join(rootDir, path, name)).exists()) modules.push(name)
      }
      if (modules.length !== 1) throw new Error(`Expected one Source entry in '${path}'`)
      path += `/${modules[0]}`
    } else {
      if (!entry.isFile() || ![".json", ".js", ".mjs"].includes(extname(path))) continue
      id = basename(path, extname(path))
    }
    if (!ID_PATTERN.test(id)) throw new Error(`Invalid Source ID "${id}"`)
    if (sources.has(id)) throw new Error(`Duplicate source ID "${id}"`)
    try {
      const module = await import(join(rootDir, path)) as { default: unknown }
      feedCount += Object.keys(resolveSource(id, module.default).feeds).length
    } catch (error) {
      throw new Error(`Invalid Source '${path}'`, { cause: error })
    }
    sources.add(id)
  }
  console.log(`Validated ${sources.size} Sources and ${feedCount} Feeds`)
}

await validate()
