import { resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"

const root = resolve(import.meta.dirname, "..")
const mode = process.argv[2] ?? "production"
if (process.argv.length > 3 || !["production", "hosted", "playground"].includes(mode)) throw new Error("Unknown Web build mode")
await buildDirectory(resolve(root, mode === "production" ? "dist" : `dist-${mode}`), async (directory) => {
  const child = Bun.spawn([process.execPath, "run", "--bun", "vite", "build", "--outDir", directory, "--mode", mode], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  })
  if (await child.exited !== 0) throw new Error("Web build failed")
})
