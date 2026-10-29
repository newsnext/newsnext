import { mkdir } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dirname, "..")
await mkdir(join(root, ".generated"), { recursive: true })
const result = await Bun.build({
  entrypoints: [join(root, "src/bridge.ts")],
  outdir: join(root, ".generated"),
  define: { NEWSNEXT_DEV_CONSOLE: JSON.stringify(process.env.ELECTROBUN_BUILD_ENV === "dev") },
  naming: "bridge.js",
  plugins: [{
    name: "desktop-electrobun-browser",
    setup(build) {
      build.onResolve({ filter: /^electrobun\/browser$/ }, () => ({ path: join(root, ".hutch/devkit/api/browser/index.ts") }))
    },
  }],
  target: "browser",
  format: "iife",
  minify: true,
})
if (!result.success) throw new AggregateError(result.logs, "Could not build the desktop bridge")
