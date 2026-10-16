import { spawnSync } from "node:child_process"
import { chmod, cp, mkdir, rm } from "node:fs/promises"
import process from "node:process"

await rm("dist", { recursive: true, force: true })
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run("bun", ["build", "src/cli.ts", "--target=node", "--outfile=dist/cli.js", "--minify", "--external=@tursodatabase/database"])
await mkdir("dist/tasks", { recursive: true })
await mkdir("dist/database", { recursive: true })
await mkdir("dist/vendor", { recursive: true })
for (const name of ["newsnext-sdk.mjs", "newsnext-source-runtime.mjs", "schemas"]) {
  await cp(`vendor/${name}`, `dist/vendor/${name}`, { recursive: true })
}
await cp("../web/dist", "dist/web", { recursive: true })
await cp("assets", "dist/assets", { recursive: true })
await cp("../../registry/sources", "dist/registry/sources", { recursive: true })
run("bun", ["build", "src/tasks/worker.mjs", "--target=node", "--outfile=dist/tasks/worker.mjs", "--minify"])
run("bun", ["build", "src/database/reader.mjs", "--target=node", "--outfile=dist/database/reader.mjs", "--minify", "--external=@tursodatabase/database"])
await chmod("dist/cli.js", 0o755)
