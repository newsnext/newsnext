import type { FeedConfig } from "@newsnext/sdk/source"

const forbiddenHeader = /^(?:host|cookie2?|set-cookie|authorization|connection|content-length|transfer-encoding|upgrade|te|trailer|proxy-.*|sec-.*|x-newsnext-.*)$/i

export function validateFeedNetwork(feedId: string, config: FeedConfig): void {
  const rules = config.network
  if (config.secrets?.length && !rules.some(rule => rule.action?.transport === "extension.background" || rule.action?.transport === "extension.tab")) {
    throw new Error(`${feedId}.secrets requires an extension network rule`)
  }
  const selectors = new Set<string>()
  for (const [index, rule] of rules.entries()) {
    const location = `${feedId}.network.${index}`
    const { condition: { origin, requestDomains, path, pathPrefix, methods }, action, priority = 1 } = rule
    if (Boolean(origin) === Boolean(requestDomains)) throw new Error(`${location}.condition must choose one of origin or requestDomains`)
    if (origin) {
      const parsed = new URL(origin)
      if (parsed.origin !== origin || !["http:", "https:"].includes(parsed.protocol)) throw new Error(`${location}.condition.origin must be a canonical HTTP(S) origin`)
    }
    if (action?.transport === "extension.tab") {
      const tab = action.tabUrl && URL.parse(action.tabUrl)
      if (!tab || !["http:", "https:"].includes(tab.protocol) || tab.username || tab.password) {
        throw new Error(`${location}.action.tabUrl must be an HTTP(S) URL without embedded credentials`)
      }
    } else if (action?.tabUrl !== undefined) {
      throw new Error(`${location}.action.tabUrl requires extension.tab`)
    }
    if (action?.credentials && ((!action.transport || action.transport === "direct") || !origin?.startsWith("https://"))) {
      throw new Error(`${location}.action.credentials requires an extension transport with an exact HTTPS origin`)
    }
    if (path && pathPrefix) throw new Error(`${location}.condition must choose one of path or pathPrefix`)
    const route = path ?? pathPrefix
    if (route !== undefined && (!route.startsWith("/") || /[?#%\\{}]|\/\//.test(route) || new URL(route, "https://example.test").pathname !== route)) {
      throw new Error(`${location}.condition requires a normalized literal path`)
    }
    const key = JSON.stringify([priority, origin, [...requestDomains ?? []].sort(), path, pathPrefix, [...methods ?? []].sort()])
    if (selectors.has(key)) throw new Error(`${location}: duplicate network condition at priority ${priority}`)
    selectors.add(key)
    const headers = new Set<string>()
    for (const [name, value] of Object.entries(action?.setRequestHeaders ?? {})) {
      const lower = name.toLowerCase()
      const control = [...value].some((character) => {
        const code = character.charCodeAt(0)
        return (code < 32 && code !== 9) || code === 127
      })
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || forbiddenHeader.test(name) || headers.has(lower) || control) {
        throw new Error(`${location}.action.setRequestHeaders has an invalid or duplicate header: ${name}`)
      }
      headers.add(lower)
    }
  }
  for (const secret of config.secrets ?? []) {
    if (secret.type !== "localStorage" || secret.refreshWhen === undefined) continue
    const origin = new URL(secret.origin).origin
    if (secret.cache !== false || !origin.startsWith("https://") || !rules.some(rule =>
      rule.action?.transport === "extension.tab" && new URL(rule.action.tabUrl!).origin === origin,
    )) {
      throw new Error(`${feedId}.secrets.${secret.key}.refreshWhen requires cache: false and a same-origin HTTPS request tab`)
    }
  }
}
