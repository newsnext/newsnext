import { Buffer } from "node:buffer"
import { request } from "node:http"
import { join } from "node:path"
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib"
import { afterEach, expect, it, vi } from "vitest"
import { acceptedEncodings, resourceCacheControl } from "../src/web-resources.ts"
import { fixture, write } from "./helpers.ts"

afterEach(() => vi.unstubAllEnvs())

it("negotiates compression preferences, exclusions and identity fallback", () => {
  expect(acceptedEncodings(null)).toEqual(["identity"])
  expect(acceptedEncodings("gzip, br")).toEqual(["br", "gzip", "identity"])
  expect(acceptedEncodings("br;q=0.4, gzip;q=0.8")).toEqual(["gzip", "br", "identity"])
  expect(acceptedEncodings("gzip;q=0, *;q=0.5")).toEqual(["br", "identity"])
  expect(acceptedEncodings("identity;q=1, br;q=0.5")).toEqual(["identity", "br"])
  expect(acceptedEncodings("*;q=0")).toEqual([])
  expect(acceptedEncodings("br;q=0, gzip;q=0, identity;q=0")).toEqual([])
  expect(acceptedEncodings("gzip;q=invalid")).toEqual(["identity"])
})

it("reserves immutable caching for generated assets and keeps documents fresh", () => {
  expect(resourceCacheControl("/assets/main-BpKE0b_J.js")).toBe("public, max-age=31536000, immutable")
  expect(resourceCacheControl("/index.html")).toBe("no-store")
  expect(resourceCacheControl("/radar.html")).toBe("no-store")
  expect(resourceCacheControl("/icon/128.png")).toBe("public, max-age=3600")
  expect(resourceCacheControl("/assets/file-abcdefghx")).toBe("public, max-age=3600")
})

function rawResource(url: string, headers: Record<string, string> = {}, method = "GET") {
  return new Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: Buffer }>((resolve, reject) => {
    const pending = request(url, { headers, method }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", chunk => chunks.push(Buffer.from(chunk)))
      response.on("end", () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on("error", reject)
    })
    pending.on("error", reject)
    pending.end()
  })
}

it("serves precompressed assets with matching HEAD metadata and conditional caching", async () => {
  await fixture(async ({ root, daemon }) => {
    const web = join(root, "web")
    const name = "assets/main-abcdefgh.js"
    const body = Buffer.from("export const greeting = 'NewsNext';\n".repeat(100))
    await write(join(web, name), body.toString())
    await Bun.write(join(web, `${name}.gz`), gzipSync(body))
    await Bun.write(join(web, `${name}.br`), brotliCompressSync(body))
    vi.stubEnv("NEWSNEXT_WEB_DIST", web)
    const url = `${daemon.web.url}/${name}`
    for (const [encoding, decode] of [["br", brotliDecompressSync], ["gzip", gunzipSync]] as const) {
      const response = await rawResource(url, { "Accept-Encoding": encoding })
      expect(response.status).toBe(200)
      expect(response.headers["content-encoding"]).toBe(encoding)
      expect(response.headers.vary).toContain("Accept-Encoding")
      expect(response.headers["cache-control"]).toContain("immutable")
      expect(decode(response.body)).toEqual(body)
      const head = await rawResource(url, { "Accept-Encoding": encoding }, "HEAD")
      expect(head.body.length).toBe(0)
      expect(head.headers["content-length"]).toBe(String(response.body.length))
      const unchanged = await rawResource(url, { "Accept-Encoding": encoding, "If-None-Match": String(response.headers.etag) })
      expect(unchanged.status).toBe(304)
      expect(unchanged.body.length).toBe(0)
    }
    const original = await rawResource(url, { "Accept-Encoding": "br;q=0, gzip;q=0" })
    expect(original.headers["content-encoding"]).toBeUndefined()
    expect(original.body).toEqual(body)
    const range = await rawResource(url, { "Accept-Encoding": "br", "Range": "bytes=0-9" })
    expect(range.headers["content-encoding"]).toBeUndefined()
    expect(range.body).toEqual(range.status === 206 ? body.subarray(0, 10) : body)
    expect((await rawResource(url, { "Accept-Encoding": "*;q=0" })).status).toBe(406)
    expect((await rawResource(url, { "If-Modified-Since": String(original.headers["last-modified"]) })).status).toBe(304)
    expect((await rawResource(url, { "If-None-Match": "\"different\"", "If-Modified-Since": String(original.headers["last-modified"]) })).status).toBe(200)
  })
})

it("keeps editable Insight documents current and revalidates shared assets", async () => {
  await fixture(async ({ root, daemon }) => {
    const url = `${daemon.web.url}/insights/test/index.html`
    const initial = await rawResource(url, {}, "HEAD")
    expect(initial.status).toBe(200)
    expect(initial.body.length).toBe(0)
    const document = await rawResource(url)
    expect(initial.headers["content-length"]).toBe(String(document.body.length))
    expect(document.body.toString()).toContain("/insights/newsnext.css")
    expect(document.headers["cache-control"]).toBe("no-store")
    const head = await rawResource(url, {}, "HEAD")
    expect(head.headers["content-length"]).toBe(String(document.body.length))
    await write(join(root, "insights/test/index.html"), "<html><head></head><body>Updated document</body></html>")
    expect((await rawResource(url)).body.toString()).toContain("Updated document")
    const shared = await rawResource(`${daemon.web.url}/insights/newsnext.js`)
    expect(shared.headers["cache-control"]).toBe("public, no-cache")
    expect((await rawResource(`${daemon.web.url}/insights/newsnext.js`, { "If-None-Match": String(shared.headers.etag) })).status).toBe(304)
    const large = join(root, "insights/test/large.bin")
    await Bun.write(large, new Uint8Array(16 * 1024 * 1024 + 1))
    expect((await rawResource(`${daemon.web.url}/insights/test/large.bin`, {}, "HEAD")).status).toBe(413)
    expect(daemon.application.logs.list().some(entry => entry.level === "warn" && entry.message.includes("File exceeds size limit"))).toBe(true)
    const files = vi.spyOn(daemon.application.insights, "viewFile").mockRejectedValueOnce(Object.assign(new Error("private filesystem failure"), { code: "EACCES" }))
    const failure = await rawResource(url)
    expect(failure.status).toBe(500)
    expect(failure.body.toString()).not.toContain("private filesystem failure")
    expect(daemon.application.logs.list().some(entry => entry.level === "error" && entry.message.includes("private filesystem failure"))).toBe(true)
    files.mockRestore()
  }, { setup: async (root) => {
    await write(join(root, "insights/test/insight.json"), { title: "Test" })
    await write(join(root, "insights/test/index.html"), "<html><head></head><body>Original</body></html>")
  } })
})
