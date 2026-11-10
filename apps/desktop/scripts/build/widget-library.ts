import { $ } from "bun"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { artifactDirectory } from "./artifacts.ts"

const root = resolve(import.meta.dirname, "../..")
await buildDirectory(process.argv[2] ?? join(artifactDirectory, "widgets"), async (output) => {
  if (process.platform !== "darwin") return
  const sources = ["WidgetRuntime", "LiveCardSnapshot", "WidgetJSON", "WidgetProjection", "WidgetStore", "DaemonClient", "WidgetPublisher", "WidgetBridge"].map(name => join(root, `widgetkit/${name}.swift`))
  await $`xcrun swiftc -swift-version 6 -O -emit-library -module-name NewsNextWidgets -target ${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx14.0 -Xlinker -install_name -Xlinker @rpath/widgetkit.dylib ${sources} -o ${join(output, "widgetkit.dylib")}`
  const exports = await $`nm -gU ${join(output, "widgetkit.dylib")}`.text()
  for (const name of ["newsnextWidgetsConnect", "newsnextWidgetsRefresh", "newsnextWidgetsStop"]) {
    if (!exports.includes(` _${name}\n`)) throw new Error(`Missing WidgetKit bridge export: ${name}`)
  }
})
