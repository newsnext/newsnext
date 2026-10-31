import { daemonCall } from "../daemon"

export async function invalidateFeedRequests(): Promise<void> {
  await daemonCall("app.invalidateFeedRequests")
}
