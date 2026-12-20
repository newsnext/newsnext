/** Read a stream once, cancelling it and returning null if the byte limit is exceeded. */
export async function readBoundedBody(body: ReadableStream<Uint8Array>, limit: number, signal?: AbortSignal) {
  const reader = body.getReader()
  // A custom stream may never settle its cancellation promise.
  const cancel = () => {
    void reader.cancel(signal?.reason).catch(() => {})
  }
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    signal?.throwIfAborted()
    let bytes = new Uint8Array(0)
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) return bytes.subarray(0, size)
      const end = size + value.byteLength
      if (end > limit) {
        cancel()
        return null
      }
      if (end > bytes.length) {
        const next = new Uint8Array(Math.min(limit, Math.max(end, bytes.length * 2)))
        next.set(bytes)
        bytes = next
      }
      bytes.set(value, size)
      size = end
    }
  } catch (error) {
    cancel()
    throw error
  } finally {
    signal?.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}
