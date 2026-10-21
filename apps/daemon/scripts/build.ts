import { cp, rm } from "node:fs/promises"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

/** Build one shared Bun module graph; entrypoints and chunks stay beside runtime assets. */
export async function buildDaemon(outdir = join(root, "dist"), extraEntrypoints: string[] = []) {
  await rm(outdir, { recursive: true, force: true })
  const result = await Bun.build({
    entrypoints: ["src/daemon.ts", "src/tasks/worker.mjs", "src/database/database-worker.mjs", "src/newsnext-sdk.ts", "src/newsnext-source-runtime.ts"].map(path => join(root, path)).concat(extraEntrypoints),
    target: "bun",
    outdir,
    naming: { entry: "[name].js", chunk: "chunk-[hash].js" },
    splitting: true,
    minify: true,
    metafile: true,
  })
  if (!result.success) throw new AggregateError(result.logs, "Daemon runtime build failed")
  await cp(join(root, "../web/dist"), join(outdir, "web"), { recursive: true })
  await cp(join(root, "assets"), join(outdir, "assets"), { recursive: true })
  return result
}

if (import.meta.main) await buildDaemon()
