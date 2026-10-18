import { build } from "bun"
import { chmod, rm } from "node:fs/promises"

await rm("dist", { recursive: true, force: true })
const result = await build({ entrypoints: ["src/cli.ts"], target: "bun", outdir: "dist", minify: true })
if (!result.success) throw new AggregateError(result.logs, "CLI build failed")
await chmod("dist/cli.js", 0o755)
