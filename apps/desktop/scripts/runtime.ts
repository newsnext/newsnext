import assert from "node:assert/strict"
import { chmod, cp, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "../../daemon/scripts/build.ts"

const root = resolve(import.meta.dirname, "..")
const outdir = join(root, ".generated/runtime")
const result = await buildDaemon(outdir, [
  join(root, "../cli/src/cli.ts"),
  join(root, "../daemon/src/host.ts"),
])
// The desktop package assembles UI and runtime assets around the daemon bundle.
const developmentWeb = process.env.ELECTROBUN_BUILD_ENV === "dev" && process.env.NEWSNEXT_DEV_WEB_URL
await cp(join(root, developmentWeb ? "../web/public/insights" : "../web/dist"), join(outdir, developmentWeb ? "web/insights" : "web"), { recursive: true })
const metadata = result.metafile!
const owners = new Map<string, string>()
for (const [output, info] of Object.entries(metadata.outputs)) {
  for (const [input, contribution] of Object.entries(info.inputs)) {
    if (contribution.bytesInOutput === 0) continue
    assert.ok(!owners.has(input), `Runtime module duplicated in ${owners.get(input)} and ${output}: ${input}`)
    owners.set(input, output)
  }
}
const visited = new Set<string>()
function verifyCLI(output: string): void {
  if (visited.has(output)) return
  visited.add(output)
  const info = metadata.outputs[output]
  if (!info) return
  for (const input of Object.keys(info.inputs)) {
    assert.ok(!/\/(?:ajv|ajv-formats)\//.test(input), `CLI must not load manifest validators: ${input}`)
    assert.ok(!/daemon\/src\/database\//.test(input), `CLI must not load daemon persistence: ${input}`)
  }
  for (const dependency of info.imports) verifyCLI(dependency.path)
}
assert.ok(metadata.outputs["./cli.js"], "CLI runtime entrypoint is missing")
verifyCLI("./cli.js")
await chmod(join(outdir, "cli.js"), 0o755)
await writeFile(join(root, ".generated/runtime-meta.json"), JSON.stringify(result.metafile, null, 2))
console.log(`Shared Bun runtime: ${result.outputs.length} modules, ${result.outputs.reduce((size, output) => size + output.size, 0)} bytes`)
