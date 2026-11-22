import { Buffer } from "node:buffer"
import { readFileSync } from "node:fs"
import { transform } from "@solidjs/compiler"

Bun.plugin({
  name: "Solid tests",
  setup(build) {
    build.onLoad({ filter: /\.[jt]sx$/ }, ({ path }) => {
      const result = transform(readFileSync(path, "utf8"), {
        filename: path,
        generate: "dom",
        dev: true,
        sourceMap: true,
      })
      const sourceMap = result.map ? `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(result.map).toString("base64")}` : ""
      return { contents: result.code + sourceMap, loader: path.endsWith(".tsx") ? "ts" : "js" }
    })
    // DOM tests exercise behavior without loading stylesheets.
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }))
  },
})
