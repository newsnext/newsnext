import { mkdir, readFile, writeFile } from "node:fs/promises"
import process from "node:process"

const root = new URL("../", import.meta.url)
const web = new URL("../../../", import.meta.url)
const check = process.argv.includes("--check")
const files = [
  ["packages/sdk/dist/newsnext-sdk.mjs", "vendor/newsnext-sdk.mjs"],
  ["packages/sdk/dist/newsnext-source-runtime.mjs", "vendor/newsnext-source-runtime.mjs"],
  ["packages/sdk/src/native-protocol.ts", "vendor/native-protocol.ts"],
  ...["plugin", "action", "insight", "source"].map(name => [`skills/newsnext-sdk/references/schemas/${name}.json`, `vendor/schemas/${name}.json`]),
]
const outputs = await Promise.all(files.map(async ([from, to]) => [to, await readFile(new URL(from, web))]))
for (const [path, expected] of outputs) {
  const target = new URL(path, root)
  if (check) {
    const current = await readFile(target)
    if (!current.equals(expected)) throw new Error(`Vendored file is stale: ${path}`)
  } else {
    await mkdir(new URL("./", target), { recursive: true })
    await writeFile(target, expected)
  }
}
console.log(`${outputs.length} vendored bundles and contracts ${check ? "verified" : "updated"}`)
