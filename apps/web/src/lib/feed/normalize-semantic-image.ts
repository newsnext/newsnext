import { LRUCache } from "@newsnext/shared/memory-cache"
import { loadProxyImage } from "../image"

const ALPHA_THRESHOLD = 16
const MAX_ANALYSIS_DIMENSION = 128
const MAX_IMAGE_BYTES = 2000000
const MAX_IMAGE_SCALE = 2
const TARGET_CONTENT_RATIO = 14 / 16
const FEED_CACHE_LIMIT = 64
interface ImageAnalysis {
  controller: AbortController
  result: Promise<number>
  waiters: number
  finished: boolean
}
const feedScaleCache = new LRUCache<string, number | ImageAnalysis>({ max: FEED_CACHE_LIMIT })
interface ImageScaleOptions {
  feedId?: string
  browserConnectionId?: string
  revision?: number
  signal?: AbortSignal
}
export function getSemanticImageScale(src: string, feedKey: string, { feedId, browserConnectionId, revision, signal }: ImageScaleOptions = {}): Promise<number> {
  if (signal?.aborted)
    return Promise.reject(signal.reason)
  const key = JSON.stringify([feedKey, src, feedId, revision, browserConnectionId])
  const cached = feedScaleCache.get(key)
  if (typeof cached === "number")
    return Promise.resolve(cached)
  let pending = cached
  if (!pending) {
    const controller = new AbortController()
    const result = Promise.withResolvers<number>()
    const analysis: ImageAnalysis = { controller, waiters: 0, finished: false, result: result.promise }
    void analyzeFeedImage(src, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), feedId, browserConnectionId).then((scale) => {
      analysis.finished = true
      if (feedScaleCache.get(key) === analysis && !controller.signal.aborted)
        feedScaleCache.set(key, scale)
      result.resolve(scale)
    }, (error) => {
      analysis.finished = true
      if (feedScaleCache.get(key) === analysis)
        feedScaleCache.delete(key)
      result.reject(error)
    })
    feedScaleCache.set(key, analysis)
    pending = analysis
  }
  const analysis = pending
  analysis.waiters++
  return new Promise<number>((resolve, reject) => {
    let waiting = true
    const release = (): boolean => {
      if (!waiting)
        return false
      waiting = false
      signal?.removeEventListener("abort", abort)
      analysis.waiters--
      if (!analysis.waiters && !analysis.finished) {
        if (feedScaleCache.get(key) === analysis)
          feedScaleCache.delete(key)
        analysis.controller.abort()
      }
      return true
    }
    function abort() {
      if (release())
        reject(signal!.reason)
    }
    signal?.addEventListener("abort", abort, { once: true })
    analysis.result.then((value) => {
      if (release())
        resolve(value)
    }, (error) => {
      if (release())
        reject(error)
    })
  })
}
async function analyzeFeedImage(src: string, signal: AbortSignal, feedId?: string, browserConnectionId?: string): Promise<number> {
  const { blob } = await loadProxyImage(src, signal, feedId, browserConnectionId)
  signal.throwIfAborted()
  if (!blob.type.startsWith("image/") || blob.size > MAX_IMAGE_BYTES)
    throw new Error("Image cannot be analyzed")
  const bitmap = await createImageBitmap(blob)
  try {
    signal.throwIfAborted()
    const canvas = document.createElement("canvas")
    const ratio = Math.min(1, MAX_ANALYSIS_DIMENSION / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context)
      throw new Error("Canvas 2D context is unavailable")
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const inset = findSymmetricVerticalInset(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
    return inset === undefined ? 1 : calculateSymmetricImageScale(inset, canvas.height)
  } finally {
    bitmap.close()
  }
}
export function calculateSymmetricImageScale(inset: number, height: number): number {
  // Marks fit their height and preserve their intrinsic width separately.
  const contentRatio = (height - inset * 2) / height
  return Math.min(MAX_IMAGE_SCALE, TARGET_CONTENT_RATIO / contentRatio)
}
export function findSymmetricVerticalInset(pixels: Uint8ClampedArray, width: number, height: number): number | undefined {
  let top: number | undefined
  let bottom = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((pixels[(y * width + x) * 4 + 3] ?? 0) <= ALPHA_THRESHOLD)
        continue
      top ??= y
      bottom = y + 1
      break
    }
  }
  return top === undefined ? undefined : Math.min(top, height - bottom)
}
