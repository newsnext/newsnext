import { readFileSync } from "node:fs"
import { extname } from "node:path"
import { pathToFileURL } from "node:url"

export function loadModuleText(path) {
  const extension = extname(path).slice(1)
  const contents = readFileSync(path, "utf8")
  // Bun's runtime plugin treats JSON text as JavaScript; preserve JSON parsing semantics.
  if (extension === "json") return { contents: `export default JSON.parse(${JSON.stringify(contents)})`, loader: "js" }
  const loader = ["jsx", "tsx"].includes(extension) ? extension : /^[cm]?ts$/.test(extension) ? "ts" : "js"
  return { contents, loader }
}

const SOURCE_HELPER_MODULE = "@newsnext/sdk/source"

/** Bind portable helpers while leaving author modules and dependencies to the runtime. */
export async function registerSourceModules(runtime) {
  const dependencies = new Set()
  const runtimeUrl = pathToFileURL(runtime).href
  const { sourceHelpers } = await import(runtimeUrl)
  const { plugin } = globalThis.Bun
  plugin({
    name: "newsnext-source-modules",
    setup(build) {
      // Register exact modules so static imports in author dependencies resolve too.
      build.module(SOURCE_HELPER_MODULE, () => ({ exports: sourceHelpers, loader: "object" }))
      build.onResolve({ filter: /^@newsnext\/sdk\/source(?:\/.*)?$/ }, ({ path }) => {
        if (path !== SOURCE_HELPER_MODULE) throw new Error("Local Sources import helpers from @newsnext/sdk/source; Source engine subpaths belong to the host")
        return { path: runtime }
      })
      build.onLoad({ filter: /\.(?:[cm]?[jt]sx?|json)$/ }, ({ path }) => {
        if (path !== runtime) dependencies.add(path)
        return loadModuleText(path)
      })
    },
  })
  return dependencies
}
