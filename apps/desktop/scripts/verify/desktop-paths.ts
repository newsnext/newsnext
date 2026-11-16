import { join } from "node:path"

export const desktopEndpoint = (endpoint: string) => `${endpoint}.desktop`
export const serverPausePath = (root: string) => join(root, "runtime", "server", "paused")
