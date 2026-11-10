import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { generatedDirectory } from "./build-context.ts"

const root = resolve(import.meta.dirname, "../..")
const output = resolve(process.argv[2] ?? join(root, generatedDirectory, "native"))
await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })

if (process.platform === "darwin") {
  await $`xcrun clang++ -dynamiclib -fobjc-arc -framework AppKit -framework WebKit -mmacosx-version-min=14.0 -Wl,-install_name,@rpath/webview.dylib ${join(root, "src/native/macos/webview.mm")} -o ${join(output, "webview.dylib")}`
  const sources = ["WidgetRuntime", "LiveCardSnapshot", "WidgetJSON", "WidgetProjection", "WidgetStore", "DaemonClient", "WidgetPublisher", "WidgetBridge"].map(name => join(root, `widgetkit/${name}.swift`))
  await $`xcrun swiftc -swift-version 6 -O -emit-library -module-name NewsNextWidgets -target ${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx14.0 -Xlinker -install_name -Xlinker @rpath/widgetkit.dylib ${sources} -o ${join(output, "widgetkit.dylib")}`
  const exports = await $`nm -gU ${join(output, "widgetkit.dylib")}`.text()
  for (const name of ["newsnextWidgetsConnect", "newsnextWidgetsRefresh", "newsnextWidgetsStop"]) {
    if (!exports.includes(` _${name}\n`)) throw new Error(`Missing WidgetKit bridge export: ${name}`)
  }
}
