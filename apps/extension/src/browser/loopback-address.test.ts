import { expect, it } from "bun:test"
import { localWebURL, loopbackHttpOrigin } from "./loopback-address"

it("accepts localhost for Web and Radar while keeping the private transport on the loopback IP", () => {
  const origin = "http://localhost:7332"
  expect(localWebURL(origin).origin).toBe(origin)
  expect(localWebURL(`${origin}/?radar=1`, "?radar=1").origin).toBe(origin)
  expect(loopbackHttpOrigin("http://127.0.0.1:7332")).toBe("http://127.0.0.1:7332")
  expect(() => loopbackHttpOrigin(origin)).toThrow()
  expect(() => localWebURL(`${origin}/?radar=1`)).toThrow()
  expect(() => localWebURL(origin, "?radar=1")).toThrow()
  for (const url of ["http://127.0.0.1:7332", "http://[::1]", "http://localhost.example", "http://user@localhost", "http://localhost/other", "http://localhost/#ticket"])
    expect(() => localWebURL(url)).toThrow()
})
