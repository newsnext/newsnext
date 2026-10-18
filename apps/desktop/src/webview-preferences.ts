import { dlopen } from "bun:ffi"
import { join } from "node:path"
import process from "node:process"

let nativePreferences: ReturnType<typeof loadNativePreferences> | undefined

function loadNativePreferences(resources: string) {
  return dlopen(join(resources, "app", "native", "webview-preferences.dylib"), {
    newsnextEnableHighRefreshRate: { args: [], returns: "i32" },
  })
}

export function enableHighRefreshRate(resources: string): void {
  if (process.platform !== "darwin") return
  try {
    nativePreferences ??= loadNativePreferences(resources)
    const count = nativePreferences.symbols.newsnextEnableHighRefreshRate()
    if (count <= 0) console.warn("WebView high refresh rate preference is unavailable; using system defaults")
  } catch (error) {
    console.warn("Could not configure WebView high refresh rate; using system defaults", error)
  }
}
