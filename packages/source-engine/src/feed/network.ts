import type { FeedNetworkRule } from "@newsnext/sdk/models"
import type { FeedConfig } from "@newsnext/sdk/source"

const forbiddenHeader = /^(?:host|cookie2?|set-cookie|authorization|connection|content-length|transfer-encoding|upgrade|te|trailer|proxy-.*|sec-.*|x-newsnext-.*)$/i

export function validateFeedNetwork(feedId: string, config: FeedConfig): void {
  const rules = config.network
  const imageProxy = config.imageProxy ?? []
  if (config.secrets?.length && !rules.some(rule => rule.transport === "extension.background" || rule.transport === "extension.tab")) {
    throw new Error(`${feedId}.secrets requires an extension network rule`)
  }
  validateRequestRoutes(`${feedId}.network`, rules)
  validateRequestRoutes(`${feedId}.imageProxy`, imageProxy)
  for (const [index, options] of imageProxy.entries()) {
    const headers = new Set<string>()
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      const lower = name.toLowerCase()
      const control = [...value].some((character) => {
        const code = character.charCodeAt(0)
        return (code < 32 && code !== 9) || code === 127
      })
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || forbiddenHeader.test(name) || headers.has(lower) || control) {
        throw new Error(`${feedId}.imageProxy.${index}.headers has an invalid or duplicate header: ${name}`)
      }
      headers.add(lower)
    }
  }
  for (const secret of config.secrets ?? []) {
    if (secret.type !== "localStorage" || secret.refreshWhen === undefined) continue
    const origin = new URL(secret.origin).origin
    if (secret.cache !== false || !origin.startsWith("https://") || !rules.some(rule =>
      rule.transport === "extension.tab" && new URL(rule.tabUrl!).origin === origin,
    )) {
      throw new Error(`${feedId}.secrets.${secret.key}.refreshWhen requires cache: false and a same-origin HTTPS request tab`)
    }
  }
}

export function validateRequestRoutes(location: string, rules: readonly FeedNetworkRule[]): void {
  const selectors = new Set<string>()
  for (const [index, rule] of rules.entries()) {
    const target = `${location}.${index}`
    const { host, scheme = "https", path, pathPrefix, methods = ["GET"], transport, tabUrl, credentials } = rule
    const wildcard = host.startsWith("*.")
    if (wildcard) {
      if (scheme !== "https" || !/^\*\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host)) {
        throw new Error(`${target}.host requires a DNS domain and the default HTTPS port for subdomain matching`)
      }
    } else {
      const origin = `${scheme}://${host}`
      if (host.startsWith(".") || host.includes("*") || URL.parse(origin)?.origin !== origin) {
        throw new Error(`${target}.host must be a canonical host with an optional port`)
      }
    }
    if (path && pathPrefix) throw new Error(`${target} must choose one of path or pathPrefix`)
    const route = path ?? pathPrefix
    if (route !== undefined && (!route.startsWith("/") || /[?#%\\{}]|\/\//.test(route) || new URL(route, "https://example.test").pathname !== route)) {
      throw new Error(`${target} requires a normalized literal path`)
    }
    const key = JSON.stringify([scheme, host, path, pathPrefix, [...methods].sort()])
    if (selectors.has(key)) throw new Error(`${target}: duplicate request selector`)
    selectors.add(key)
    if (transport === "extension.tab") {
      const tab = tabUrl && URL.parse(tabUrl)
      if (!tab || !["http:", "https:"].includes(tab.protocol) || tab.username || tab.password) {
        throw new Error(`${target}.tabUrl must be an HTTP(S) URL without embedded credentials`)
      }
    } else if (tabUrl !== undefined) {
      throw new Error(`${target}.tabUrl requires extension.tab`)
    }
    if (credentials && ((!transport || transport === "direct") || scheme !== "https" || wildcard)) {
      throw new Error(`${target}.credentials requires an extension transport with an exact HTTPS host`)
    }
  }
}
