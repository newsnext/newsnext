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
}
