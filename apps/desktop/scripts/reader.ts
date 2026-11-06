import { join, resolve } from "node:path"
import process from "node:process"
import { generatedDirectory } from "./build-environment"

const root = resolve(import.meta.dirname, "..")
const result = await Bun.build({
  entrypoints: [join(root, "src/reader/index.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  outdir: process.argv[2] ?? join(root, generatedDirectory, "resources/app"),
  naming: "peek-reader.js",
})
if (!result.success)
  throw new AggregateError(result.logs, "Could not build Peek reader")
