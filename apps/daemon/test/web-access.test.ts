import { expect, it } from "vitest"
import { isLocalWebRequest } from "../src/tooling/web-access.ts"

it.each([
  ["127.0.0.1", "localhost:7332"],
  ["::1", "[::1]:7332"],
  ["::ffff:127.0.0.1", "127.0.0.1:7332"],
  ["127.0.0.2", "127.2.3.4:7332"],
])("recognizes loopback peers and hosts: %s / %s", (peer, host) => {
  expect(isLocalWebRequest(peer, host)).toBe(true)
})

it.each([
  ["192.168.2.20", "localhost:7332"],
  ["::ffff:192.168.2.20", "127.0.0.1:7332"],
  ["127.0.0.1", "192.168.2.50:7332"],
  ["127.0.0.1", "localhost.example.com:7332"],
  ["127.0.0.1", "[::ffff:192.168.2.50]:7332"],
  ["127.0.0.1", undefined],
  [undefined, "localhost:7332"],
])("rejects non-loopback peers or hosts: %s / %s", (peer, host) => {
  expect(isLocalWebRequest(peer, host)).toBe(false)
})
