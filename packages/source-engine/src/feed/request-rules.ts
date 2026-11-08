import type { FeedRequestRule } from "@newsnext/sdk/models"

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
    : item)
}
function includesDomain(parent: string, child: string): boolean {
  return parent === child || child.endsWith(`.${parent}`)
}
function overlappingDomain(left: FeedRequestRule, right: FeedRequestRule): string | undefined {
  const excluded = [...left.condition.excludedRequestDomains ?? [], ...right.condition.excludedRequestDomains ?? []].map(domain => domain.toLowerCase())
  for (const first of left.condition.requestDomains) {
    for (const second of right.condition.requestDomains) {
      const a = first.toLowerCase()
      const b = second.toLowerCase()
      const domain = includesDomain(a, b) ? b : includesDomain(b, a) ? a : undefined
      if (domain && !excluded.some(exclusion => includesDomain(exclusion, domain)))
        return domain
    }
  }
}
function methodsOverlap(left: FeedRequestRule, right: FeedRequestRule): boolean {
  const methods = left.condition.requestMethods ?? right.condition.requestMethods
  if (!methods)
    return true
  return methods.some(method => (!right.condition.requestMethods || right.condition.requestMethods.includes(method))
    && !left.condition.excludedRequestMethods?.includes(method)
    && !right.condition.excludedRequestMethods?.includes(method))
}

/** Validate the combined session rules before registering them with the browser. */
export function normalizeRequestRules(rules: readonly FeedRequestRule[]): FeedRequestRule[] {
  const unique = [...new Map(rules.map(rule => [canonical(rule), rule])).entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([, rule]) => rule)
  if (unique.length > 5000)
    throw new Error("Too many request rules")
  const headers = new Map<string, { rule: FeedRequestRule, modification: string }[]>()
  for (const rule of unique) {
    if (rule.action.type !== "modifyHeaders")
      continue
    for (const kind of ["requestHeaders", "responseHeaders"] as const) {
      for (const header of rule.action[kind] ?? []) {
        const name = header.header.toLowerCase()
        const priority = rule.priority ?? 1
        const key = `${priority}:${kind}:${name}`
        const modification = canonical({ operation: header.operation, value: header.value })
        const previous = headers.get(key) ?? []
        for (const entry of previous) {
          if (entry.modification === modification || !methodsOverlap(entry.rule, rule))
            continue
          const domain = overlappingDomain(entry.rule, rule)
          if (domain)
            throw new Error(`Conflicting ${kind === "requestHeaders" ? "request" : "response"} header rules for "${name}" on "${domain}" at priority ${priority}; use a shared value or distinct priorities`)
        }
        previous.push({ rule, modification })
        headers.set(key, previous)
      }
    }
  }
  return unique
}
