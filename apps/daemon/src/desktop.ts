import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

export const desktopEndpoint = (endpoint: string) => `${endpoint}.desktop`
export const desktopPausePath = (root: string) => join(root, "runtime", "desktop", "paused")
export function pauseDesktop(root: string): void {
  const path = desktopPausePath(root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, "NewsNext was explicitly stopped. Open the desktop app to resume.\n")
}
