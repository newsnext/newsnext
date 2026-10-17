import type { SourceRequestRule } from "@newsnext/sdk/models"

const domainMatches = (hostname: string, domain: string): boolean => hostname === domain || hostname.endsWith(`.${domain}`)

/** Only domain-scoped image header rules can authorize daemon image requests. */
export function imageRequestHeaders(url: URL, rules: readonly SourceRequestRule[]): Headers {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("Invalid image URL")
  const matching = rules.filter(({ action, condition }) => {
    if (action.type !== "modifyHeaders" || !action.requestHeaders?.length)
      return false
    if (!condition.requestDomains?.some(domain => domainMatches(url.hostname, domain.toLowerCase())))
      return false
    if (condition.excludedRequestDomains?.some(domain => domainMatches(url.hostname, domain.toLowerCase())))
      return false
    if ((condition.resourceTypes && !condition.resourceTypes.includes("image")) || condition.excludedResourceTypes?.includes("image"))
      return false
    // Do not widen rules whose URL, initiator or tab constraints cannot be reproduced here.
    return Object.keys(condition).every(key => ["requestDomains", "excludedRequestDomains", "resourceTypes", "excludedResourceTypes"].includes(key))
  }).sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1))
  if (!matching.length)
    throw new Error("No configured image request rule matches this URL")
  const headers = new Headers()
  const operations = new Map<string, string>()
  const unique = new Map(matching.map(rule => [JSON.stringify(rule), rule]))
  for (const rule of unique.values()) {
    for (const modification of rule.action.requestHeaders ?? []) {
      const name = modification.header.toLowerCase()
      const previous = operations.get(name)
      if (previous === "remove" || (previous && modification.operation !== "append"))
        continue
      if (modification.operation === "remove")
        headers.delete(name)
      else if (modification.operation === "append")
        headers.append(name, modification.value!)
      else
        headers.set(name, modification.value!)
      operations.set(name, modification.operation)
    }
  }
  return headers
}
