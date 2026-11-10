import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { artifactDirectory } from "./artifacts"

const root = resolve(import.meta.dirname, "../..")
await buildDirectory(process.argv[2] ?? join(artifactDirectory, "reader"), async (output) => {
  const result = await Bun.build({
    entrypoints: [join(root, "src/reader/index.ts")],
    target: "browser",
    format: "iife",
    minify: true,
    outdir: output,
    naming: "peek-reader.js",
  })
  if (!result.success)
    throw new AggregateError(result.logs, "Could not build Peek reader")
})
