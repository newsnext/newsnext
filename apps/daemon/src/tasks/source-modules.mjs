import { plugin } from "bun"
import { readFileSync } from "node:fs"
import { extname } from "node:path"
import { pathToFileURL } from "node:url"

export function loadModule(path, contents = readFileSync(path)) {
  const extension = extname(path).slice(1)
  const source = contents.toString("utf8")
  if (extension === "json") return { exports: { default: JSON.parse(source) }, loader: "object" }
  const loader = ["jsx", "tsx"].includes(extension) ? extension : /^[cm]?ts$/.test(extension) ? "ts" : "js"
  return { contents: source, loader }
}

/** Bind Source helpers while leaving author modules and dependencies to Bun. */
export async function registerFeedModules(runtime) {
  const dependencies = new Set()
  const { feedHelpers } = await import(pathToFileURL(runtime).href)
  plugin({
    name: "newsnext-source-modules",
    setup(build) {
      // Register exact modules so static imports in author dependencies resolve too.
      build.module("@newsnext/sdk/source", () => ({ exports: feedHelpers, loader: "object" }))
      build.onResolve({ filter: /^@newsnext\/sdk\/source\// }, () => {
        throw new Error("Local Feeds import helpers from @newsnext/sdk/source; Feed engine subpaths belong to the host")
      })
      build.onLoad({ filter: /\.(?:[cm]?[jt]sx?|json)$/ }, ({ path }) => {
        if (path !== runtime) dependencies.add(path)
        return loadModule(path)
      })
    },
  })
  return dependencies
}
