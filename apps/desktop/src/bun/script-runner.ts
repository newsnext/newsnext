import { resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"

const script = process.argv[2]
if (!script || script.startsWith("-")) {
  console.error("Expected a JavaScript or TypeScript file followed by its arguments")
  process.exit(64)
}
const path = resolve(script)
process.argv.splice(1, 2, path)
// Imported scripts deliberately do not receive import.meta.main.
// Shipped entrypoints execute unconditionally; this is a script runtime, not Bun's CLI.
// eslint-disable-next-line antfu/no-top-level-await
await import(pathToFileURL(path).href)
