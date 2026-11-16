import { cp } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/tooling/directory"

const root = resolve(import.meta.dirname, "../../apps/daemon")
export const daemonBuildDirectory = join(root, "dist")
export async function buildDaemon(outdir = daemonBuildDirectory, options: { librariesOnly?: boolean } = {}) {
  return buildDirectory(outdir, async (directory) => {
    for (const script of ["generate-contracts.ts", "verify-feed-parity.ts"]) {
      const generated = Bun.spawn([process.execPath, join(import.meta.dirname, script), "--check"], { stdout: "inherit", stderr: "inherit" })
      if (await generated.exited !== 0) throw new Error("Go contracts are stale; run bun run generate")
    }
    const result = await Bun.build({
      entrypoints: ["script-executor", "source-executor", "sdk-client", "fetch-api", "source-api", "source-html", "source-transforms", "source-hash", "analytics-api"].map(name => join(root, `src/runtime/${name}.ts`)),
      target: "browser",
      outdir: directory,
      naming: { entry: "[name].js", chunk: "chunk-[hash].js" },
      splitting: true,
      minify: true,
      external: ["node:*"],
      plugins: [{
        name: "go-processing-only",
        setup(build) {
          build.onResolve({ filter: /^(?:cheerio|htmlparser2|domhandler|domutils|dom-serializer|css-select)(?:\/|$)/ }, ({ path }) => {
            throw new Error(`Go runtime must not bundle the JavaScript HTML backend: ${path}`)
          })
        },
      }],
    })
    if (!result.success) throw new AggregateError(result.logs, "Script library build failed")
    await cp(join(root, "assets"), join(directory, "assets"), { recursive: true })
    if (!options.librariesOnly) {
      const compile = Bun.spawn(["go", "build", "-trimpath", "-ldflags=-s -w", "-o", join(directory, process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"), "./cmd/newsnext-server"], { cwd: root, stdout: "inherit", stderr: "inherit" })
      if (await compile.exited !== 0) throw new Error("Go server build failed")
    }
  })
}
if (import.meta.main) await buildDaemon(undefined, { librariesOnly: process.argv.includes("--libraries-only") })
