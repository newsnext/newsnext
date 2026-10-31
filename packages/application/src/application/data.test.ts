import type { ApplicationData } from "./data"
import { describe, expect, it } from "vitest"
import { assertApplicationDataIntegrity, createEmptyApplicationData, createInitialApplicationData, ensureApplicationDataIntegrity, getScopedApplicationLiveCards } from "./data"

describe("ensureApplicationDataIntegrity", () => {
  it("uses the supplied name when creating the initial Board", () => {
    const data = ensureApplicationDataIntegrity(createEmptyApplicationData(), {
      boardId: "board",
      boardName: "我的看板",
      createdAt: 1,
    })

    expect(data.boards.board).toMatchObject({
      createdAt: 1,
      name: "我的看板",
    })
    expect(data.boardOrder).toEqual(["board"])
  })
})

it("validates entity relationships and timestamps directly on ApplicationData", () => {
  const data = createInitialApplicationData({ boardId: "board", createdAt: 1 })
  data.liveCards.card = { historyScopeId: "daemon", feedId: "rss:feed", createdAt: 1, source: { color: "slate", title: "RSS" }, patch: {} }
  data.boards.board!.nowLayer.liveCards.push("card")
  expect(() => assertApplicationDataIntegrity(data)).not.toThrow()
  expect(getScopedApplicationLiveCards(data).map(card => card.cardId)).toEqual(["card"])
  for (const change of [
    () => {
      data.liveCards.card!.createdAt = -1
    },
    () => {
      data.liveCards.card!.historyScopeId = ""
    },
    () => {
      data.liveCards.card!.feedId = ""
    },
    () => {
      data.liveCards.card!.patch = [] as never
    },
  ]) {
    const original: ApplicationData["liveCards"][string] = structuredClone(data.liveCards.card!)
    change()
    expect(() => assertApplicationDataIntegrity(data)).toThrow("LiveCard identity")
    data.liveCards.card = original
  }
  data.boards.board!.nowLayer.liveCards = []
  expect(() => assertApplicationDataIntegrity(data)).toThrow("All cards and widgets")
  expect(() => getScopedApplicationLiveCards(data, ["constructor"])).toThrow("Unknown Board")
  expect(() => getScopedApplicationLiveCards(data, [], ["constructor"])).toThrow("Unknown LiveCard")
})
