import { cp, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "../../daemon/scripts/build.ts"
import { developmentUrl, generatedDirectory } from "./build-environment.ts"

const root = resolve(import.meta.dirname, "..")
const outdir = process.argv[2] ?? join(root, generatedDirectory, "runtime")
const result = await buildDaemon(outdir)
await cp(join(root, developmentUrl ? "../web/public/insights" : "../web/dist"), join(outdir, developmentUrl ? "web/insights" : "web"), { recursive: true })
await writeFile(join(root, generatedDirectory, "runtime-meta.json"), JSON.stringify(result.metafile, null, 2))
console.log(`moejs script libraries: ${result.outputs.length} modules`)
