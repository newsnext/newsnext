import type { CollectionStatus } from "../vendor/native-protocol.ts"
import { join } from "node:path"
import { expect, it } from "vitest"
import { eventually, fixture, write } from "./helpers.ts"

it("collects through the daemon loader without a connected browser Worker", async () => {
  await fixture(async ({ daemon }) => {
    const app = daemon.application.app
    await app.call("app.environment", { fetchEnvironment: "node" })
    const boards = await app.action("board.list", {}) as { id: string }[]
    const card = await app.action("liveCard.create", { boardId: boards[0]!.id, sourceId: "automatic:feed", patch: {} }) as { cardId: string }
    let status: CollectionStatus
    await eventually(async () => {
      status = await daemon.application.collection.status()
      return status.streams.some(stream => stream.cardIds.includes(card.cardId) && stream.policy.lastOutcome === "fresh" && stream.resolved)
    }, 10000)
    expect(daemon.application.workers.clients.size).toBe(0)
    expect(status!.streams[0]).toMatchObject({ workerId: "daemon", policy: { lastOutcome: "fresh" } })
    const history = await daemon.database.query({ type: "datasets" }) as { datasets: { workerId: string }[] }
    expect(history.datasets).toEqual([expect.objectContaining({ workerId: "daemon" })])
  }, { setup: async root => write(join(root, "sources/automatic.js"), `export default { title: "Automatic", color: "slate", sources: { feed: { loader: { type: "custom", load: async () => ({ items: [{ title: "Automatic", url: "https://example.com/automatic" }] }) } } } }`) })
}, 20000)
