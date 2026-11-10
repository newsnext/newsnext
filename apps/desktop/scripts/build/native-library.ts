import { $ } from "bun"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { artifactDirectory } from "./artifacts.ts"

const root = resolve(import.meta.dirname, "../..")
await buildDirectory(process.argv[2] ?? join(artifactDirectory, "native"), async (output) => {
  if (process.platform === "darwin") {
    await $`xcrun clang++ -dynamiclib -fobjc-arc -framework AppKit -framework WebKit -mmacosx-version-min=14.0 -Wl,-install_name,@rpath/webview.dylib ${join(root, "src/native/macos/webview.mm")} -o ${join(output, "webview.dylib")}`
  }
})
