/** @jest-environment happy-dom */
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, onTestFinished, vi } from "bun:test"
import { invalidateProxyImages, loadProxyImage } from "./image"

const src = "https://example.com/avatar.png"
const feedId = "images:feed"
function mountImage(transport = "direct") {
  const fetchImage = vi.fn(async () => new Response("icon", {
    headers: { "X-NewsNext-Image-Transport": transport, "X-NewsNext-Image-Cache-Ms": "60000" },
  }))
  vi.stubGlobal("fetch", fetchImage)
  const revoke = vi.spyOn(URL, "revokeObjectURL")
  const [mounted, setMounted] = createSignal(true)
  const [active, setActive] = createSignal(true)
  const [revision, setRevision] = createSignal(1)
  const onError = vi.fn()
  const scope = {
    feedId,
    get active() {
      return active()
    },
    get revision() {
      return revision()
    },
  }
  const root = document.createElement("div")
  const dispose = render(() => (
    <ImageProxyContext value={loadProxyImage}>
      <ImageRequestContext value={scope}>
        {mounted() && <ProxiedImage src={src} onError={onError} />}
      </ImageRequestContext>
    </ImageProxyContext>
  ), root)
  onTestFinished(() => {
    dispose()
    revoke.mockRestore()
    invalidateProxyImages()
    vi.unstubAllGlobals()
  })
  const image = () => root.querySelector("img")!
  flush()
  return { image, setMounted, setActive, setRevision, fetchImage, revoke, onError }
}

it("separates pending and cached images by extension", async () => {
  const { fetchImage } = mountImage("extension.fetch")
  const load = (browser: string) => loadProxyImage(src, new AbortController().signal, feedId, browser)
  const [first, second] = await Promise.all([load("work"), load("personal")])
  expect(first).not.toBe(second)
  expect(await load("work")).toBe(first)
  expect(fetchImage).toHaveBeenCalledTimes(2)
  expect(fetchImage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: JSON.stringify({ url: src, feedId, browserConnectionId: "work" }) }))
})

it("uses a fresh proxy blob on remount without waiting for another original failure", async () => {
  const { image, setMounted, setActive, fetchImage, revoke } = mountImage()
  expect(image().src).toBe(src)
  image().dispatchEvent(new Event("error"))
  await vi.waitFor(() => expect(image().src).toMatch(/^blob:/))
  const first = image().src
  setMounted(false)
  flush()
  expect(revoke).toHaveBeenCalledWith(first)
  setActive(false)
  setMounted(true)
  flush()
  expect(image().hasAttribute("src")).toBe(false)
  setActive(true)
  flush()
  await vi.waitFor(() => expect(image().src).toMatch(/^blob:/))
  expect(image().src).not.toBe(first)
  expect(fetchImage).toHaveBeenCalledOnce()
  setMounted(false)
  flush()
  invalidateProxyImages()
  setMounted(true)
  flush()
  expect(image().src).toBe(src)
})

it("tries the original exactly once if a cached blob cannot be decoded", async () => {
  const { image, setMounted, onError, fetchImage } = mountImage()
  setMounted(false)
  flush()
  await loadProxyImage(src, new AbortController().signal, feedId)
  setMounted(true)
  flush()
  expect(image().src).toMatch(/^blob:/)
  image().dispatchEvent(new Event("error"))
  flush()
  expect(image().src).toBe(src)
  expect(onError).not.toHaveBeenCalled()
  image().dispatchEvent(new Event("error"))
  flush()
  expect(onError).toHaveBeenCalledOnce()
  expect(fetchImage).toHaveBeenCalledOnce()
  expect(image().src).toBe(src)
})

it("releases a cached browser image when the selected browser changes", async () => {
  const { image, setMounted, setRevision, revoke } = mountImage("extension.fetch")
  setMounted(false)
  flush()
  await loadProxyImage(src, new AbortController().signal, feedId)
  setMounted(true)
  flush()
  const cached = image().src
  expect(cached).toMatch(/^blob:/)
  image().dispatchEvent(new Event("load"))
  flush()
  invalidateProxyImages()
  setRevision(2)
  flush()
  expect(revoke).toHaveBeenCalledWith(cached)
  expect(image().src).toBe(src)
})
