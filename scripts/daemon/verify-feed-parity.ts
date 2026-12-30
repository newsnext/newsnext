import { readFile } from "node:fs/promises"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { validateNewsItems } from "@newsnext/source-engine/loaders/result"
import { parseFeedParams } from "@newsnext/source-engine/params"
import { expandFeedConfig } from "@newsnext/source-engine/source"
import { compileFeedRequest } from "@newsnext/source-engine/templates/request"

type Input = Record<string, any>
const stable = (value: unknown): string => JSON.stringify(value, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)

// Fixed semantic fixtures also check helpers used by Source authoring and Radar.
const fixtures: { name: string, operation: string, input: Input, expected?: unknown, error?: string, typeError?: boolean }[] = JSON.parse(await readFile(new URL("../../apps/daemon/internal/server/testdata/feed.json", import.meta.url), "utf8"))
for (const fixture of fixtures) {
  const { input, operation } = fixture
  const itemFailure = fixture.error?.match(/^Invalid Feed loader result: (items\[\d+\]\S*) /)?.[1]
  if (operation === "output" && (!fixture.error || itemFailure)) {
    // Web imports only the items. The loader envelope and metadata are Go-owned.
    let items
    try {
      items = validateNewsItems(input.value.items)
    } catch (error) {
      if (itemFailure && error instanceof TypeError && error.message.startsWith(`Invalid Feed loader result: ${itemFailure} `)) continue
      throw error
    }
    if (fixture.error || stable(items) !== stable((fixture.expected as Input).items)) {
      throw new Error(`Web news items differ from the fixture: ${fixture.name}`)
    }
    continue
  }
  if (operation === "summary" && !fixture.error) {
    const card = input.card
    const inputKey = stable([{ feedId: card.feedId, params: card.patch?.params ?? {}, ...(card.metadata === undefined ? {} : { metadata: card.metadata }) }])
    if ((fixture.expected as Input).inputKey !== inputKey) throw new Error(`Card input identity differs from JavaScript: ${fixture.name}`)
  }
  if (!["params", "metadata", "snippets", "request"].includes(operation)) continue
  let result: unknown
  let failure: unknown
  try {
    if (operation === "snippets") result = expandFeedConfig(input.feed, input.snippets)
    else if (operation === "request") result = compileFeedRequest(input.config, "example:feed.loader").renderRequestUrl(input.scope)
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
