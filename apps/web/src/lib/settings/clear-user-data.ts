import { daemonCall } from "../daemon"

export async function clearNonPortableUserData(): Promise<void> {
  await daemonCall("app.clearCaches")
}
