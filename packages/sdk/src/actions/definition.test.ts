import * as Type from "typebox"
import { describe, expect, it } from "bun:test"
import { createActionCatalog, defineActionContract } from "./definition.js"

describe("action catalog", () => {
  const listBoards = defineActionContract({
    name: "board.list",
    kind: "query",
    description: "List Boards",
    params: Type.Object({}),
    result: Type.Array(Type.String()),
  })
  const createBoard = defineActionContract({
    name: "board.create",
    kind: "mutation",
    description: "Create a Board",
    params: Type.Object({ name: Type.String() }),
    result: Type.Object({ boardId: Type.String() }),
  })

  it("indexes combined contract lists by their declared names", () => {
    const catalog = createActionCatalog([createBoard, listBoards])

    expect(Object.keys(catalog)).toEqual(["board.create", "board.list"])
    expect(catalog["board.create"]).toBe(createBoard)
    expect(catalog["board.list"]).toBe(listBoards)
  })

  it("rejects duplicate names instead of replacing a contract", () => {
    expect(() => createActionCatalog([listBoards, { ...createBoard, name: listBoards.name }]))
      .toThrow("Duplicate Action name 'board.list'")
  })
})
