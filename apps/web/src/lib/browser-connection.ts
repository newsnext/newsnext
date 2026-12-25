import type { BrowserConnection } from "@newsnext/sdk/models"

const browserNames = new Map([
  ["opera-gx", "Opera GX"],
  ["librewolf", "LibreWolf"],
  ["atlas", "ChatGPT Atlas"],
  ["ego-lite", "ego lite"],
])

export function connectionLabel({ browser, id, name }: BrowserConnection, distinguish = false) {
  const app = browserNames.get(browser) ?? browser.charAt(0).toUpperCase() + browser.slice(1)
  const suffix = name || (distinguish ? id.slice(0, 8) : "")
  return suffix ? `${app} · ${suffix}` : app
}
