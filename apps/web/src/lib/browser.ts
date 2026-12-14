import { daemonCall } from "./daemon"

/** Authentication stays in the browser that supplies the Feed's session. */
export function openLoginUrl(url: string): void {
  void daemonCall("actions.execute", { name: "browser.openLogin", input: { url } }).catch(console.error)
}
