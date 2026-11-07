import { readFile } from "node:fs/promises"
import { createLiveCardSummary } from "@newsnext/application/feed/live-cards"
import { resolveFeedMetadata } from "@newsnext/source-engine/core/metadata"
import { compileFeedRequest } from "@newsnext/source-engine/core/request-templates"
import { assignFeedDefaults } from "@newsnext/source-engine/core/resolver"
import { normalizeFeedParams } from "@newsnext/source-engine/request"

type Input = Record<string, any>
const stable = (value: unknown): string => JSON.stringify(value, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)

function summary(input: Input) {
  const { card, definition, checkedAt } = input
  let { snapshot } = input
  if (snapshot) {
    try {
      const feed = definition ?? snapshot.result.feed
      if (snapshot.result.feed.id !== card.feedId || (definition && definition.version !== snapshot.result.feed.version)
        || stable(normalizeFeedParams(feed, card.patch.params ?? {})) !== stable(snapshot.params)) {
        snapshot = null
      }
    } catch {
      snapshot = null
    }
  }
  return createLiveCardSummary(card, { definition, snapshot, checkedAt })
}

// Fixed semantic fixtures also check helpers used by Web forms and Radar.
const fixtures: { name: string, operation: string, input: Input, expected?: unknown, error?: string, typeError?: boolean }[] = JSON.parse(await readFile(new URL("../internal/server/testdata/feed.json", import.meta.url), "utf8"))
for (const fixture of fixtures) {
  const { input, operation } = fixture
  if (!["params", "metadata", "summary", "defaults", "request"].includes(operation)) continue
  let result: unknown
  let failure: unknown
  try {
    if (operation === "defaults") result = assignFeedDefaults(input.feed, input.defaults)
    else if (operation === "request") result = compileFeedRequest(input.config, "example:feed.loader").renderRequestUrl(input.scope, input.baseUrl)
    else result = operation === "params" ? normalizeFeedParams(input.feed, input.params) : operation === "metadata" ? resolveFeedMetadata(input.feed, input.params) : summary(input)
  } catch (error) {
    failure = error
  }
  const matches = fixture.typeError
    ? failure instanceof TypeError
    : fixture.error
      ? failure instanceof Error && failure.message === fixture.error
      : failure === undefined && stable(result) === stable(fixture.expected)
  if (!matches) throw new Error(`Portable Feed behavior differs from the fixture: ${fixture.name}`)
}
