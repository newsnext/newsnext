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

const FEED_HELPER_MODULE = "@newsnext/sdk/source"

/** Bind portable helpers while leaving author modules and dependencies to the runtime. */
export async function registerFeedModules(runtime) {
  const dependencies = new Set()
  const runtimeUrl = pathToFileURL(runtime).href
  const { feedHelpers } = await import(runtimeUrl)
  const { plugin } = globalThis.Bun
  plugin({
    name: "newsnext-source-modules",
    setup(build) {
      // Register exact modules so static imports in author dependencies resolve too.
      build.module(FEED_HELPER_MODULE, () => ({ exports: feedHelpers, loader: "object" }))
      build.onResolve({ filter: /^@newsnext\/sdk\/source(?:\/.*)?$/ }, ({ path }) => {
        if (path !== FEED_HELPER_MODULE) throw new Error("Local Feeds import helpers from @newsnext/sdk/source; Feed engine subpaths belong to the host")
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
