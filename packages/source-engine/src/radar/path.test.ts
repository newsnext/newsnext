import { describe, expect, it } from "bun:test"
import { compileRadarPath } from "./path"

describe("radar paths", () => {
  it("returns decoded named parameters and slash-joined wildcard segments", () => {
    expect(compileRadarPath("/users/:id")("/users/Alice%20Smith")).toEqual({ id: "Alice Smith" })
    expect(compileRadarPath("/files/*parts")("/files/a/b")).toEqual({ parts: "a/b" })
    expect(compileRadarPath("/users{/:id}")("/users")).toEqual({})
    expect(compileRadarPath("/users/:id")("/files/a")).toBeNull()
  })
})
