import type { FeedRequestRule } from "@newsnext/sdk/models"
import { FEED_LIMITS } from "../limits"

export function matchesCapabilityHost(hostname: string, declaredHost: string): boolean {
  const normalizedHostname = hostname.toLowerCase()
  const normalizedDeclaredHost = declaredHost.trim().toLowerCase()

  if (normalizedDeclaredHost === "*") {
    return true
  }

  if (normalizedDeclaredHost.startsWith("*.")) {
    const parentHost = normalizedDeclaredHost.slice(2)
    // WHY: "*.example.com" intentionally also matches the apex "example.com"; splitting them would force duplicate declarations.
    return normalizedHostname === parentHost || normalizedHostname.endsWith(`.${parentHost}`)
  }

  return normalizedHostname === normalizedDeclaredHost
}

export function assertNetworkCapability(
  feedId: string,
  url: string,
  declaredHosts: readonly string[],
): void {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    throw new Error(`Feed "${feedId}" has an invalid network URL: ${url}`)
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error(`Feed "${feedId}" cannot request unsupported protocol "${parsedUrl.protocol}"`)
  }

  if (declaredHosts.some(host => matchesCapabilityHost(parsedUrl.hostname, host))) {
    return
  }

  throw new Error(
    `Feed "${feedId}" attempted to access undeclared host "${parsedUrl.hostname}"`,
  )
}

/** Source schemas validate structure; this checks resolved Feed semantics. */
export function validateFeedRequestRules(
  feedId: string,
  requestRules: readonly FeedRequestRule[] | undefined,
  declaredHosts: readonly string[],
): void {
  for (const [ruleIndex, rule] of (requestRules ?? []).entries()) {
    for (const domain of rule.condition.requestDomains) {
      if (!declaredHosts.some(host => matchesCapabilityHost(domain, host))) {
        throw new Error(`Feed "${feedId}" request rule ${ruleIndex} uses undeclared domain "${domain}"`)
      }
    }
    if (rule.action.type === "modifyHeaders") {
      const count = (rule.action.requestHeaders?.length ?? 0) + (rule.action.responseHeaders?.length ?? 0)
      if (count === 0 || count > FEED_LIMITS.maxRequestHeadersPerRule)
        throw new Error(`Feed "${feedId}" request rule ${ruleIndex} has invalid header modifications`)
    }
  }
}
