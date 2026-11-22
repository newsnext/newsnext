import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { CardDropDestination } from "./card-drop-target"
import { describe, expect, it } from "bun:test"
import { getCardDropDestination, getCardDropTargetData } from "./card-drop-target"

function dropEvent(destination: CardDropDestination, options: { x?: number, y?: number, registered?: boolean, data?: Record<string | symbol, unknown> } = {}) {
  const element = { getBoundingClientRect: () => ({ left: 100, top: 20, right: 180, bottom: 64 }) }
  return {
    location: {
      current: {
        input: { clientX: options.x ?? 140, clientY: options.y ?? 40 },
        dropTargets: options.registered === false ? [] : [{ element, data: options.data ?? getCardDropTargetData(destination) }],
      },
    },
  } as unknown as Pick<ElementEventBasePayload, "location">
}

describe("card drag destinations", () => {
  it("distinguishes moving to a Board from deleting", () => {
    expect(getCardDropDestination(dropEvent({ kind: "board", boardId: "reading" }))).toEqual({ kind: "board", boardId: "reading" })
    expect(getCardDropDestination(dropEvent({ kind: "trash" }))).toEqual({ kind: "trash" })
  })

  it("ignores canceled drags and destinations retained outside their bounds", () => {
    for (const destination of [{ kind: "trash" }, { kind: "board", boardId: "reading" }] as const) {
      expect(getCardDropDestination(dropEvent(destination, { registered: false }))).toBeUndefined()
      expect(getCardDropDestination(dropEvent(destination, { x: 99 }))).toBeUndefined()
      expect(getCardDropDestination(dropEvent(destination, { x: 181 }))).toBeUndefined()
      expect(getCardDropDestination(dropEvent(destination, { y: 19 }))).toBeUndefined()
      expect(getCardDropDestination(dropEvent(destination, { y: 65 }))).toBeUndefined()
    }
  })

  it("does not treat unrelated drop target data as an island action", () => {
    expect(getCardDropDestination(dropEvent({ kind: "trash" }, { data: { kind: "trash" } }))).toBeUndefined()
    expect(getCardDropDestination(dropEvent({ kind: "board", boardId: "reading" }, { data: { kind: "board", boardId: "reading" } }))).toBeUndefined()
  })
})
