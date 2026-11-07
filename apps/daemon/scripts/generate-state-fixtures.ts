import type { ApplicationData } from "@newsnext/application/application/index"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import * as mutations from "@newsnext/application/application/index"

const initial: ApplicationData = {
  version: 14,
  boardOrder: ["reading", "target"],
  boards: {
    reading: { color: "blue", createdAt: 1, layer: "now", name: "Reading", nowLayer: { liveCards: ["one", "two"] }, nextLayer: { liveWidgets: ["first", "second"] } },
    target: { color: "purple", createdAt: 2, layer: "next", name: "Target", nowLayer: { liveCards: [] }, nextLayer: { liveWidgets: [] } },
  },
  liveCards: {
    one: { createdAt: 1, patch: { params: { name: "alice", limit: 10 }, metadata: { desc: "Custom" } }, initialMetadata: { title: ["Alice"] }, source: { color: "blue", title: "Test" }, feedId: "test:feed", historyScopeId: "daemon" },
    two: { createdAt: 2, patch: {}, source: { color: "blue", title: "Test" }, feedId: "test:feed", historyScopeId: "daemon" },
  },
  liveWidgets: {
    first: { insightId: "test", dataScope: { type: "cards", cardIds: ["one", "two"] }, layout: { width: 2, height: 2 }, patch: { metadata: { title: "Original" }, params: { limit: 10 } } },
    second: { insightId: "test", dataScope: { type: "board" }, layout: { width: 2, height: 2 } },
  },
}
const handlers: Record<string, (data: ApplicationData, input: any) => { data: ApplicationData }> = {
  "board.update": mutations.updateBoardMutation,
  "board.delete": mutations.deleteBoardMutation,
  "nowLayer.setManualOrder": mutations.setNowLayerManualOrderMutation,
  "nextLayer.setManualOrder": mutations.setNextLayerManualOrderMutation,
  "liveCard.configure": mutations.configureLiveCardMutation,
  "liveCard.move": mutations.moveLiveCardMutation,
  "liveCard.delete": mutations.deleteLiveCardMutation,
  "liveCard.resetMetadata": mutations.resetLiveCardMetadataMutation,
  "liveCard.resetParams": mutations.resetLiveCardParamsMutation,
  "liveWidget.configure": mutations.configureLiveWidgetMutation,
  "liveWidget.move": mutations.moveLiveWidgetMutation,
  "liveWidget.delete": mutations.deleteLiveWidgetMutation,
  "liveWidget.resetMetadata": mutations.resetLiveWidgetMetadataMutation,
  "liveWidget.resetParams": mutations.resetLiveWidgetParamsMutation,
  "liveWidget.setLayouts": mutations.setLiveWidgetLayoutsMutation,
}
const cases: [string, object][] = [
  ["board.update", { boardId: "reading", name: " Renamed ", layer: "next" }],
  ["board.update", { boardId: "reading", name: " " }],
  ["board.delete", { boardId: "reading", targetBoardId: "target" }],
  ["board.delete", { boardId: "reading", deleteLiveCards: true }],
  ["board.delete", { boardId: "reading", targetBoardId: "reading" }],
  ["nowLayer.setManualOrder", { boardId: "reading", liveCards: ["two", "one"] }],
  ["nowLayer.setManualOrder", { boardId: "reading", liveCards: ["one", "one"] }],
  ["nextLayer.setManualOrder", { boardId: "reading", liveWidgetIds: ["second", "first"] }],
  ["liveCard.configure", { cardId: "one", patch: { params: { name: "bob" } } }],
  ["liveCard.configure", { cardId: "one", patch: { params: { name: "alice" } } }],
  ["liveCard.configure", { cardId: "one", patch: { params: { name: null } } }],
  ["liveCard.configure", { cardId: "one", patch: { metadata: null, params: null } }],
  ["liveCard.resetMetadata", { cardId: "one" }],
  ["liveCard.resetParams", { cardId: "one" }],
  ["liveCard.move", { cardId: "one", boardId: "target" }],
  ["liveCard.delete", { cardId: "one" }],
  ["liveWidget.configure", { liveWidgetId: "first", patch: { metadata: { title: " New " }, params: { limit: 5 } } }],
  ["liveWidget.configure", { liveWidgetId: "first", patch: { metadata: { title: " " }, dataScope: null } }],
  ["liveWidget.configure", { liveWidgetId: "first", patch: { metadata: null, params: null } }],
  ["liveWidget.configure", { liveWidgetId: "first", patch: { dataScope: { type: "cards", cardIds: ["missing"] } } }],
  ["liveWidget.resetMetadata", { liveWidgetId: "first" }],
  ["liveWidget.resetParams", { liveWidgetId: "first" }],
  ["liveWidget.move", { liveWidgetId: "first", boardId: "target" }],
  ["liveWidget.delete", { liveWidgetId: "first" }],
  ["liveWidget.setLayouts", { boardId: "reading", liveWidgets: [{ liveWidgetId: "second", width: 4, height: 3 }, { liveWidgetId: "first", width: 2, height: 2 }] }],
]
const fixtures = cases.map(([name, input]) => {
  try {
    return { name, input, expected: handlers[name]!(structuredClone(initial), input).data }
  } catch {
    return { name, input, invalid: true }
  }
})
const path = resolve(import.meta.dirname, "../internal/server/testdata/application.gen.json")
await mkdir(resolve(path, ".."), { recursive: true })
const contents = `${JSON.stringify({ initial, fixtures }, null, 2)}\n`
if (process.argv.includes("--check")) {
  if (await readFile(path, "utf8").catch(() => "") !== contents) throw new Error("Application parity fixtures are stale")
} else if (await readFile(path, "utf8").catch(() => "") !== contents) {
  await writeFile(path, contents)
}
