import { expect, it } from "bun:test"
import { feedText } from "./text"

it("derives readable text from ordered title segments without changing entities", () => {
  const entity = { id: "test:repo", name: " Repo ", url: "/repo" }
  expect(feedText([entity, " Issues ", ""])).toBe("Repo · Issues")
  expect(entity.name).toBe(" Repo ")
})
