import assert from "node:assert/strict"
import { cp, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { buildDaemon } from "../../daemon/scripts/build.ts"
import { developmentUrl, generatedDirectory } from "./build-environment.ts"

const root = resolve(import.meta.dirname, "..")
const outdir = join(root, generatedDirectory, "runtime")
const result = await buildDaemon(outdir, [join(root, "src/bun/desktop-host.ts")])
// The desktop package assembles UI and runtime assets around the daemon bundle.
await cp(join(root, developmentUrl ? "../web/public/insights" : "../web/dist"), join(outdir, developmentUrl ? "web/insights" : "web"), { recursive: true })
const metadata = result.metafile!
const owners = new Map<string, string>()
for (const [output, info] of Object.entries(metadata.outputs)) {
  for (const [input, contribution] of Object.entries(info.inputs)) {
    if (contribution.bytesInOutput === 0) continue
    assert.ok(!owners.has(input), `Runtime module duplicated in ${owners.get(input)} and ${output}: ${input}`)
    owners.set(input, output)
  }
}
await writeFile(join(root, generatedDirectory, "runtime-meta.json"), JSON.stringify(result.metafile, null, 2))
console.log(`Shared Bun runtime: ${result.outputs.length} modules, ${result.outputs.reduce((size, output) => size + output.size, 0)} bytes`)
