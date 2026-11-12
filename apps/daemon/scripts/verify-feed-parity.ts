import { readFile } from "node:fs/promises"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { assignFeedDefaults } from "@newsnext/source-engine/feed/resolver"
import { parseFeedParams } from "@newsnext/source-engine/params"
import { compileFeedRequest } from "@newsnext/source-engine/templates/request"

type Input = Record<string, any>
const stable = (value: unknown): string => JSON.stringify(value, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)

// Fixed semantic fixtures also check helpers used by Source authoring and Radar.
const fixtures: { name: string, operation: string, input: Input, expected?: unknown, error?: string, typeError?: boolean }[] = JSON.parse(await readFile(new URL("../internal/server/testdata/feed.json", import.meta.url), "utf8"))
for (const fixture of fixtures) {
  const { input, operation } = fixture
  if (operation === "summary" && !fixture.error) {
    const card = input.card
    const inputKey = stable([{ feedId: card.feedId, params: card.patch?.params ?? {}, ...(card.initialMetadata === undefined ? {} : { initialMetadata: card.initialMetadata }) }])
    if ((fixture.expected as Input).inputKey !== inputKey) throw new Error(`Card input identity differs from JavaScript: ${fixture.name}`)
  }
  if (!["params", "metadata", "defaults", "request"].includes(operation)) continue
  let result: unknown
  let failure: unknown
  try {
    if (operation === "defaults") result = assignFeedDefaults(input.feed, input.defaults)
    else if (operation === "request") result = compileFeedRequest(input.config, "example:feed.loader").renderRequestUrl(input.scope, input.baseUrl)
    else if (operation === "params") result = parseFeedParams(input.feed.params, input.params)
    else result = resolveFeedMetadata(input.feed, input.params)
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
