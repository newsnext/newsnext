import type { Collection } from "../src/collection.ts"
import { join } from "node:path"
import { expect, it } from "vitest"
import { Policy } from "../src/collection.ts"
import { eventually, fixture, write } from "./helpers.ts"

it("restores the current policy format and discards incomplete policies", () => {
  const policy = new Policy(0)
  policy.cached(100)
  const restored = new Policy(100, policy.json())
  expect(restored.restored).toBe(true)
  expect(restored.status()).toEqual(policy.status())
  const { last_fetched_at: _lastFetchedAt, ...incomplete } = policy.data
  const reset = new Policy(100, incomplete)
  expect(reset.restored).toBe(false)
  expect(reset.status().lastOutcome).toBeNull()
})

it("backs off for browser error codes without treating browser text as a connection failure", () => {
  const policy = new Policy(0)
  policy.failed(0, "API response contained an unsupported browser value")
  expect(policy.status().nextRunAt).toBe(60000)
  policy.failed(60000, "Connection unavailable", "BROWSER_DISCONNECTED")
  expect(policy.status().nextRunAt).toBe(660000)
  expect(policy.data.last_error_code).toBe("BROWSER_DISCONNECTED")
  policy.cached(660000)
  expect(policy.data.last_error_code).toBeNull()
})

it("collects through the daemon loader without a connected browser", async () => {
  await fixture(async ({ daemon }) => {
    const app = daemon.application.app
    const boards = await app.action("board.list", {}) as { id: string }[]
    const card = await app.action("liveCard.create", { boardId: boards[0]!.id, feedId: "automatic:feed", patch: {} }) as { cardId: string }
    let status: Awaited<ReturnType<Collection["status"]>>
    await eventually(async () => {
      status = await daemon.application.collection.status()
      return status.streams.some(stream => stream.cardIds.includes(card.cardId) && stream.policy.lastOutcome === "fresh" && stream.resolved)
    }, 10000)
    expect(daemon.application.browsers.clients.size).toBe(0)
    expect(status!.streams[0]).toMatchObject({ historyScopeId: "daemon", policy: { lastOutcome: "fresh" } })
    const history = await daemon.database.query({ type: "datasets" }) as { datasets: { historyScopeId: string }[] }
    expect(history.datasets).toEqual([expect.objectContaining({ historyScopeId: "daemon" })])
  }, { setup: async root => write(join(root, "sources/automatic.js"), `export default { title: "Automatic", color: "slate", feeds: { feed: { loader: { type: "custom", load: async () => ({ items: [{ title: "Automatic", url: "https://example.com/automatic" }] }) } } } }`) })
}, 20000)
