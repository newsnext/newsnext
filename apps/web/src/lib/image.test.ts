import { beforeEach, expect, it, vi } from "bun:test"
import { invalidateProxyImages, loadProxyImage } from "./image"

const daemonFetch = vi.hoisted(() => vi.fn())
const getDaemonBackend = vi.hoisted(() => vi.fn())
vi.mock("./daemon", () => ({ daemonFetch, getDaemonBackend }))
beforeEach(() => {
  vi.resetAllMocks()
  getDaemonBackend.mockReturnValue("http://127.0.0.1:2333")
  invalidateProxyImages()
})

it.each(["direct", "extension.background", "extension.tab"])("reads the %s image transport", async (transport) => {
  daemonFetch.mockResolvedValue(new Response("image", { headers: { "Content-Type": "image/png", "X-NewsNext-Image-Transport": transport } }))
  const result = await loadProxyImage("https://image.test/avatar.png", new AbortController().signal)
  expect(result.browserDependent).toBe(transport !== "direct")
  expect(result.blob.type).toBe("image/png")
})

it.each([undefined, "unknown", "browser", "daemon"])("rejects invalid image transport metadata %s", async (transport) => {
  const headers: Record<string, string> = { "Content-Type": "image/png" }
  if (transport) headers["X-NewsNext-Image-Transport"] = transport
  daemonFetch.mockResolvedValue(new Response("image", { headers }))
  await expect(loadProxyImage("https://image.test/avatar.png", new AbortController().signal)).rejects.toThrow("Invalid image proxy transport")
})

const src = "https://image.test/avatar.png"
const feedId = "images:feed"
const imageResponse = (cacheMs?: string) => new Response("image", {
  headers: { "X-NewsNext-Image-Transport": "direct", ...(cacheMs ? { "X-NewsNext-Image-Cache-Ms": cacheMs } : {}) },
})
const loadImage = (feed = feedId) => loadProxyImage(src, new AbortController().signal, feed)

it("shares one POST across simultaneous consumers and reuses the fresh image on remount", async () => {
  daemonFetch.mockImplementation(async () => imageResponse("60000"))
  const images = await Promise.all(Array.from({ length: 10 }, () => loadImage()))
  expect(daemonFetch).toHaveBeenCalledOnce()
  expect(images.every(result => result.blob === images[0]!.blob)).toBe(true)
  expect((await loadImage()).blob).toBe(images[0]!.blob)
  expect(daemonFetch).toHaveBeenCalledOnce()
})

it("keeps image reuse scoped to the daemon and Feed", async () => {
  daemonFetch.mockImplementation(async () => imageResponse("60000"))
  const first = await loadImage()
  expect(loadProxyImage.cached(src, feedId)).toBe(first)
  expect(loadProxyImage.cached(src)).toBeUndefined()
  expect(loadProxyImage.cached(src, "images:other")).toBeUndefined()
  await loadImage("images:other")
  getDaemonBackend.mockReturnValue("http://127.0.0.1:2334")
  expect(loadProxyImage.cached(src, feedId)).toBeUndefined()
  await loadImage()
  expect(daemonFetch).toHaveBeenCalledTimes(3)
})

it.each([undefined, "0", "invalid"])("fetches again after a response with cache lifetime %s", async (cacheMs) => {
  daemonFetch.mockImplementation(async () => imageResponse(cacheMs))
  await loadImage()
  expect(loadProxyImage.cached(src, feedId)).toBeUndefined()
  await loadImage()
  expect(daemonFetch).toHaveBeenCalledTimes(2)
})

it("keeps the shared POST alive until the last consumer cancels", async () => {
  const response = Promise.withResolvers<Response>()
  daemonFetch.mockReturnValueOnce(response.promise).mockImplementation(async () => imageResponse())
  const first = new AbortController()
  const second = new AbortController()
  const firstImage = loadProxyImage(src, first.signal, feedId)
  const secondImage = loadProxyImage(src, second.signal, feedId)
  const { signal } = daemonFetch.mock.calls[0]![1] as RequestInit
  first.abort()
  await expect(firstImage).rejects.toBe(first.signal.reason)
  expect(signal?.aborted).toBe(false)
  second.abort()
  await expect(secondImage).rejects.toBe(second.signal.reason)
  expect(signal?.aborted).toBe(true)
  response.resolve(imageResponse("60000"))
  await loadImage()
  expect(daemonFetch).toHaveBeenCalledTimes(2)
})

it("does not reuse cached or still-loading images after invalidation", async () => {
  const oldResponse = Promise.withResolvers<Response>()
  daemonFetch.mockReturnValueOnce(oldResponse.promise).mockImplementation(async () => imageResponse("60000"))
  const oldImage = loadImage()
  expect(loadProxyImage.cached(src, feedId)).toBeUndefined()
  invalidateProxyImages()
  const newImage = await loadImage()
  oldResponse.resolve(imageResponse("60000"))
  expect((await oldImage).blob).not.toBe(newImage.blob)
  expect((await loadImage()).blob).toBe(newImage.blob)
  invalidateProxyImages()
  expect(loadProxyImage.cached(src, feedId)).toBeUndefined()
  expect((await loadImage()).blob).not.toBe(newImage.blob)
  expect(daemonFetch).toHaveBeenCalledTimes(3)
})
