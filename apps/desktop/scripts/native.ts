import { mkdir, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dirname, "..")
const output = join(root, ".generated", "native")
await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })

if (process.platform === "darwin") {
  const result = Bun.spawn([
    "xcrun",
    "clang++",
    "-dynamiclib",
    "-fobjc-arc",
    "-framework",
    "AppKit",
    "-framework",
    "WebKit",
    "-framework",
    "QuartzCore",
    "-mmacosx-version-min=14.0",
    join(root, "src", "native", "macos", "webview.mm"),
    "-o",
    join(output, "webview.dylib"),
  ], { stdout: "inherit", stderr: "inherit" })
  if (await result.exited !== 0) throw new Error("Could not build macOS WebView helpers")
}
