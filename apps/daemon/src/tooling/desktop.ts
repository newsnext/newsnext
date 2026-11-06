import { join } from "node:path"

export const desktopEndpoint = (endpoint: string) => `${endpoint}.desktop`
export const desktopPausePath = (root: string) => join(root, "runtime", "desktop", "paused")
