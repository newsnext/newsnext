import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { createPortableSchemaFiles } from "./schema-files"
import { createSchemaValidators } from "./schema-validators"

const directory = fileURLToPath(
  new URL("../../../skills/newsnext-sdk/references/schemas/", import.meta.url),
)
const check = process.argv.includes("--check")
const validators = fileURLToPath(new URL("../src/schemas/compiled/", import.meta.url))
const files = [
  ...Array.from(createPortableSchemaFiles(), ([name, schema]) => ({ path: join(directory, name), expected: `${JSON.stringify(schema, null, 2)}\n` })),
  ...Array.from(createSchemaValidators(), ([name, expected]) => ({ path: join(validators, name), expected })),
]

let stale = false
for (const { path, expected } of files) {
  const actual = await readFile(path, "utf8").catch(() => undefined)
  if (actual === expected) continue
  if (check) {
    console.error(`Outdated generated schema: ${path}`)
    stale = true
  } else {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, expected)
    console.log(`Generated ${path}`)
  }
}

if (stale) process.exitCode = 1
