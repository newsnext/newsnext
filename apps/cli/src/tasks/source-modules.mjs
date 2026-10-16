import { readFileSync } from "node:fs"
import * as nodeModule from "node:module"
import { extname } from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"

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
export async function registerSourceModules(entry, runtime) {
  const dependencies = new Set()
  const runtimeUrl = pathToFileURL(runtime).href
  const { sourceHelpers } = await import(runtimeUrl)
  if (process.versions.bun) {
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
  // Author imports expose the same namespace on both runtimes, excluding host bridge functions.
  const helpersUrl = `${runtimeUrl}#source-helpers`
  const helpersModule = `export const { ${Object.keys(sourceHelpers).join(", ")} } = (await import(${JSON.stringify(runtimeUrl)})).sourceHelpers`
  const sourceRoot = new URL(".", pathToFileURL(entry)).href
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === SOURCE_HELPER_MODULE) return { url: helpersUrl, shortCircuit: true }
      if (specifier.startsWith("@newsnext/sdk/source/")) throw new Error("Local Sources import helpers from @newsnext/sdk/source; Source engine subpaths belong to the host")
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url === helpersUrl) return { format: "module", source: helpersModule, shortCircuit: true }
      if (url.startsWith("file:") && url !== runtimeUrl) dependencies.add(fileURLToPath(url))
      // Author-owned .js files are ESM; installed dependencies keep their package semantics.
      if (url.startsWith(sourceRoot) && new URL(url).pathname.endsWith(".js") && !url.includes("/node_modules/")) {
        return nextLoad(url, { ...context, format: "module" })
      }
      return nextLoad(url, context)
    },
  })
  return dependencies
}
