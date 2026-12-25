import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test"
import { calculateSymmetricImageScale, findSymmetricVerticalInset } from "./normalize-semantic-image"

const loadProxyImage = vi.hoisted(() => vi.fn())
vi.mock("../image", () => ({ loadProxyImage }))

describe("semantic image normalization", () => {
  it("finds symmetric transparent vertical padding", () => {
    const pixels = new Uint8ClampedArray(4 * 4 * 4)
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]] as const) {
      pixels[(y * 4 + x) * 4 + 3] = 255
    }

    expect(findSymmetricVerticalInset(pixels, 4, 4)).toBe(1)
  })

  it("uses the smaller inset when edge pixels are asymmetric", () => {
    const pixels = new Uint8ClampedArray(2 * 4 * 4)
    pixels[(1 * 2) * 4 + 3] = 255
    pixels[(3 * 2) * 4 + 3] = 255

    expect(findSymmetricVerticalInset(pixels, 2, 4)).toBe(0)
  })

  it("calculates the mark scale from its visible content height", () => {
    expect(calculateSymmetricImageScale(15, 72)).toBe(1.5)
  })

  it("gives full-bleed and padded marks the same visible height", () => {
    const fullBleedScale = calculateSymmetricImageScale(0, 42)
    const paddedScale = calculateSymmetricImageScale(15, 72)
    expect(16 * fullBleedScale).toBe(14)
    expect(16 * (42 / 72) * paddedScale).toBe(14)
  })

  it("bounds enlargement for images with excessive padding", () => {
    expect(calculateSymmetricImageScale(35, 72)).toBe(2)
  })

  it("ignores fully transparent and near-transparent pixels", () => {
    const pixels = new Uint8ClampedArray(2 * 2 * 4)
    pixels[3] = 16

    expect(findSymmetricVerticalInset(pixels, 2, 2)).toBeUndefined()
  })
})

describe("semantic image analysis cache", () => {
  let getSemanticImageScale: typeof import("./normalize-semantic-image").getSemanticImageScale
  let pixels: Uint8ClampedArray
  const close = vi.fn()

  beforeEach(async () => {
    vi.resetModules()
    getSemanticImageScale = (await import("./normalize-semantic-image")).getSemanticImageScale
    pixels = new Uint8ClampedArray(4 * 16 * 4)
    pixels[(4 * 4 + 1) * 4 + 3] = 255
    pixels[(11 * 4 + 1) * 4 + 3] = 255
    loadProxyImage.mockResolvedValue({ blob: new Blob(["image"], { type: "image/png" }), browserDependent: false })
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 4, height: 16, close }))
    vi.stubGlobal("document", { createElement: () => ({
      getContext: () => ({ drawImage: vi.fn(), getImageData: () => ({ data: pixels }) }),
    }) })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it("shares concurrent analysis and reuses the result for the same image", async () => {
    const first = getSemanticImageScale("https://example.com/first.png", "feed")
    const second = getSemanticImageScale("https://example.com/first.png", "feed")
    expect(await Promise.all([first, second])).toEqual([1.75, 1.75])
    expect(await getSemanticImageScale("https://example.com/first.png", "feed")).toBe(1.75)
    expect(loadProxyImage).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })

  it("recalibrates when the image URL changes within the same Feed", async () => {
    expect(await getSemanticImageScale("https://example.com/first.png", "feed")).toBe(1.75)
    pixels.fill(255)
    expect(await getSemanticImageScale("https://example.com/second.png", "feed")).toBe(0.875)
    expect(loadProxyImage).toHaveBeenCalledTimes(2)
  })

  it("caches successful analysis that needs no scaling", async () => {
    pixels.fill(0)
    expect(await getSemanticImageScale("https://example.com/image.png", "feed")).toBe(1)
    expect(await getSemanticImageScale("https://example.com/image.png", "feed")).toBe(1)
    expect(loadProxyImage).toHaveBeenCalledOnce()
  })

  it("passes the Feed ID and partitions calibration by browser revision", async () => {
    await getSemanticImageScale("https://example.com/image.png", "card", { feedId: "images:cached", revision: 1 })
    expect(loadProxyImage).toHaveBeenCalledWith("https://example.com/image.png", expect.any(AbortSignal), "images:cached", undefined)
    await getSemanticImageScale("https://example.com/image.png", "card", { feedId: "images:cached", revision: 1 })
    expect(loadProxyImage).toHaveBeenCalledOnce()
    await getSemanticImageScale("https://example.com/image.png", "card", { feedId: "images:cached", revision: 2 })
    await getSemanticImageScale("https://example.com/image.png", "card", { feedId: "images:cached", revision: 2, browserConnectionId: "work" })
    expect(loadProxyImage).toHaveBeenCalledTimes(3)
    expect(loadProxyImage).toHaveBeenLastCalledWith("https://example.com/image.png", expect.any(AbortSignal), "images:cached", "work")
  })

  it("retries after an analysis failure", async () => {
    loadProxyImage.mockRejectedValueOnce(new Error("Image unavailable"))
    await expect(getSemanticImageScale("https://example.com/image.png", "feed")).rejects.toThrow("Image unavailable")
    expect(await getSemanticImageScale("https://example.com/image.png", "feed")).toBe(1.75)
    expect(loadProxyImage).toHaveBeenCalledTimes(2)
  })

  it("keeps shared analysis alive while another visible caller still needs it", async () => {
    let signal!: AbortSignal
    let finish!: () => void
    loadProxyImage.mockImplementationOnce((_src, currentSignal) => {
      signal = currentSignal
      return new Promise((resolve) => {
        finish = () => resolve({ blob: new Blob(["image"], { type: "image/png" }), browserDependent: false })
      })
    })
    const caller = new AbortController()
    const first = getSemanticImageScale("https://example.com/shared.png", "feed", { signal: caller.signal })
    const second = getSemanticImageScale("https://example.com/shared.png", "feed")
    caller.abort()
    await expect(first).rejects.toMatchObject({ name: "AbortError" })
    expect(signal.aborted).toBe(false)
    finish()
    expect(await second).toBe(1.75)
    expect(loadProxyImage).toHaveBeenCalledOnce()
  })

  it("aborts abandoned image transport and retries on the next visible request", async () => {
    let signal!: AbortSignal
    loadProxyImage.mockImplementationOnce((_src, currentSignal) => {
      signal = currentSignal
      return new Promise((_resolve, reject) => currentSignal.addEventListener("abort", () => reject(currentSignal.reason), { once: true }))
    })
    const caller = new AbortController()
    const pending = getSemanticImageScale("https://example.com/abandoned.png", "feed", { signal: caller.signal })
    caller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(signal.aborted).toBe(true)
    expect(await getSemanticImageScale("https://example.com/abandoned.png", "feed")).toBe(1.75)
    expect(loadProxyImage).toHaveBeenCalledTimes(2)
  })

  it("lets an evicted analysis finish without restoring it to the cache", async () => {
    let release!: (blob: Blob) => void
    loadProxyImage.mockReturnValueOnce(new Promise((resolve) => {
      release = blob => resolve({ blob, browserDependent: false })
    }))
    const pending = getSemanticImageScale("https://example.com/first.png", "first")
    for (let index = 0; index < 64; index++) {
      await getSemanticImageScale(`https://example.com/${index}.png`, `feed-${index}`)
    }
    release(new Blob(["image"], { type: "image/png" }))
    expect(await pending).toBe(1.75)
    expect(await getSemanticImageScale("https://example.com/first.png", "first")).toBe(1.75)
    expect(loadProxyImage).toHaveBeenCalledTimes(66)
  })
})
