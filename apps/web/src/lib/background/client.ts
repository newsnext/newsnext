import type { BackgroundService } from "./contract"
import { daemonCall } from "../daemon"

export function createBackgroundClient(): BackgroundService {
  return { action: { execute: (name, input) => daemonCall("app.action", { name, input }) }, rankingHistory: input => daemonCall("app.ranking", input) }
}
