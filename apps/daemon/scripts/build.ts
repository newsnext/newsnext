import { cp, mkdir, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dirname, "..")
export async function buildDaemon(outdir = join(root, "dist"), options: { librariesOnly?: boolean } = {}) {
  await rm(outdir, { recursive: true, force: true })
  await mkdir(outdir, { recursive: true })
  for (const script of ["generate-go.ts", "generate-parity.ts", "verify-feed-parity.ts"]) {
    const generated = Bun.spawn([process.execPath, join(root, "scripts", script)], { stdout: "inherit", stderr: "inherit" })
    if (await generated.exited !== 0) throw new Error("Go contract generation failed")
  }
  const result = await Bun.build({
    entrypoints: ["script", "feed", "sdk", "fetch", "source", "analytics"].map(name => join(root, `src/runtime/${name}.ts`)),
    target: "browser",
    outdir,
    naming: { entry: "[name].js", chunk: "chunk-[hash].js" },
    splitting: true,
    minify: true,
    metafile: true,
    external: ["node:*", "@newsnext/sdk/source", "@newsnext/sdk/analytics", "@newsnext/sdk/fetch"],
    plugins: [{
      name: "portable-character-decoder",
      setup(build) {
        build.onResolve({ filter: /^decode-named-character-reference$/ }, args => ({ path: Bun.resolveSync("decode-named-character-reference", dirname(args.importer)) }))
      },
    }],
  })
  if (!result.success) throw new AggregateError(result.logs, "Script library build failed")
  await cp(join(root, "assets"), join(outdir, "assets"), { recursive: true })
  if (!options.librariesOnly) {
    const compile = Bun.spawn(["go", "build", "-trimpath", "-ldflags=-s -w", "-o", join(outdir, process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"), "./cmd/newsnext-server"], { cwd: root, stdout: "inherit", stderr: "inherit" })
    if (await compile.exited !== 0) throw new Error("Go server build failed")
  }
  return result
}
if (import.meta.main) await buildDaemon(undefined, { librariesOnly: process.argv.includes("--libraries-only") })
