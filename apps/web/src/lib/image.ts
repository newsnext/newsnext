import type { ImageProxyResult } from "@newsnext/ui/hooks/use-proxied-image"
import { LRUCache } from "@newsnext/shared/memory-cache"
import { daemonFetch, getDaemonBackend } from "./daemon"

interface ImageRequest {
  controller: AbortController
  result: Promise<ImageProxyResult>
  waiters: number
  finished: boolean
}

const MAX_CACHE_MS = 5 * 60_000
const images = new LRUCache<string, ImageProxyResult>({
  max: 128,
  maxSize: 32 * 1024 * 1024,
  sizeCalculation: result => Math.max(1, result.blob.size),
})
const pending = new Map<string, ImageRequest>()

function imageKey(src: string, feedId?: string, browserConnectionId?: string): string {
  return JSON.stringify([getDaemonBackend(), feedId, browserConnectionId, src])
}

export function invalidateProxyImages(): void {
  images.clear()
  pending.clear()
}

export async function loadProxyImage(src: string, signal: AbortSignal, feedId?: string, browserConnectionId?: string): Promise<ImageProxyResult> {
  signal.throwIfAborted()
  const key = imageKey(src, feedId, browserConnectionId)
  const cached = images.get(key)
  if (cached)
    return cached

  let request = pending.get(key)
  if (!request) {
    const controller = new AbortController()
    const current: ImageRequest = {
      controller,
      waiters: 0,
      finished: false,
      result: daemonFetch("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: src, feedId, browserConnectionId }),
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok)
          throw new Error(`Image proxy failed (${response.status})`)
        const transport = response.headers.get("X-NewsNext-Image-Transport")
        if (transport !== "direct" && transport !== "extension.fetch") {
          await response.body?.cancel()
          throw new Error("Invalid image proxy transport")
        }
        const remaining = Number(response.headers.get("X-NewsNext-Image-Cache-Ms"))
        const expires = performance.now() + Math.min(remaining, MAX_CACHE_MS)
        const result = {
          blob: await response.blob(),
          browserDependent: transport !== "direct",
        }
        const ttl = Math.floor(expires - performance.now())
        if (Number.isSafeInteger(remaining) && ttl > 0 && pending.get(key) === current)
          images.set(key, result, { ttl })
        return result
      }).finally(() => {
        current.finished = true
        if (pending.get(key) === current)
          pending.delete(key)
      }),
    }
    pending.set(key, current)
    request = current
  }

  const current = request
  current.waiters++
  return new Promise((resolve, reject) => {
    const release = () => {
      signal.removeEventListener("abort", abort)
      current.waiters--
    }
    function abort() {
      release()
      if (!current.waiters && !current.finished) {
        if (pending.get(key) === current)
          pending.delete(key)
        current.controller.abort()
      }
      reject(signal.reason)
    }
    signal.addEventListener("abort", abort, { once: true })
    void current.result.then((result) => {
      if (!signal.aborted) {
        release()
        resolve(result)
      }
    }, (error) => {
      if (!signal.aborted) {
        release()
        reject(error)
      }
    })
  })
}

loadProxyImage.cached = (src: string, feedId?: string, browserConnectionId?: string) => /^https?:\/\//i.test(src) ? images.get(imageKey(src, feedId, browserConnectionId)) : undefined
