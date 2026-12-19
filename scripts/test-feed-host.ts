import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import process from "node:process"
import { fileURLToPath } from "node:url"

export function callNative(method: "inspectFeed" | "compileSource" | "parseLoader" | "embeddedJson" | "parseRss" | "normalizeOutput" | "htmlToMarkdown" | "extractHtml" | "stripHtml", ...args: unknown[]): any {
  const token = `${randomUUID()}:`
  const encode = (value: any): any => {
    if (value === undefined) return `${token}undefined`
    if (typeof value === "number" && !Number.isFinite(value)) return token + String(value)
    if (typeof value === "function") return `${token}function`
    if (value instanceof Uint8Array) return Array.from(value)
    if (Array.isArray(value)) return value.map(encode)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
    return value
  }
  const input = JSON.stringify({ method, token, args: encode(args) })
  const host = process.env.NEWSNEXT_TEST_FEED_HOST
  if (!host) throw new Error("Run Feed bridge tests with bun scripts/test-js.ts")
  const result = spawnSync(host, ["-test.run=^TestFeedRuntimeBridge$"], {
    cwd: fileURLToPath(new URL("../apps/daemon/internal/server", import.meta.url)),
    env: { ...process.env, NEWSNEXT_FEED_TEST_BRIDGE: "1" },
    input,
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 32 * 1024 * 1024,
  })
  const line = result.stdout?.split("\n").find(line => line.startsWith("newsnext-feed:"))
  if (result.error || result.status !== 0 || !line) throw new Error(`Go Feed bridge failed: ${result.error ?? result.stderr ?? result.stdout}`)
  const response = JSON.parse(line.slice("newsnext-feed:".length))
  if (response.error) throw new TypeError(response.error)
  const decode = (value: any): any => {
    if (typeof value === "string" && value.startsWith(token)) {
      const name = value.slice(token.length)
      if (name === "undefined") return undefined
      if (name === "NaN") return NaN
      if (name === "Infinity") return Infinity
      if (name === "-Infinity") return -Infinity
    }
    if (Array.isArray(value)) return value.map(decode)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, decode(child)]))
    return value
  }
  return decode(response.result)
}
