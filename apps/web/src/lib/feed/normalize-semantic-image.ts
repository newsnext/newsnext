import { LRUCache } from "@newsnext/shared/memory-cache"
import { loadProxyImage } from "../image"

const ALPHA_THRESHOLD = 16
const MAX_ANALYSIS_DIMENSION = 128
const MAX_IMAGE_BYTES = 2000000
const MAX_IMAGE_SCALE = 2
const TARGET_CONTENT_RATIO = 14 / 16
const FEED_CACHE_LIMIT = 64
const feedScaleCache = new LRUCache<string, number, { src: string, feedId?: string }>({
  max: FEED_CACHE_LIMIT,
  // Eviction drops reuse, but callers already analyzing an image can still finish.
  ignoreFetchAbort: true,
  fetchMethod: (_key, _previous, options) => analyzeFeedImage(options.context.src, options.context.feedId),
})
export function getSemanticImageScale(src: string, feedKey: string, feedId?: string, revision?: number): Promise<number> {
  return feedScaleCache.forceFetch(JSON.stringify([feedKey, src, feedId, revision]), { context: { src, feedId } })
}
async function analyzeFeedImage(src: string, feedId?: string): Promise<number> {
  const { blob } = await loadProxyImage(src, AbortSignal.timeout(15000), feedId)
  if (!blob.type.startsWith("image/") || blob.size > MAX_IMAGE_BYTES)
    throw new Error("Image cannot be analyzed")
  const bitmap = await createImageBitmap(blob)
  try {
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
