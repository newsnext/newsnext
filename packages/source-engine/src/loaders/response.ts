// Drain the callback's own Response while its VM and network lease are alive.
// This also handles synthesized responses, streams and non-UTF-8 byte sequences.
export async function readLoaderBytes(result: Response) {
  if (!result.body) return new Uint8Array()
  const reader = result.body.getReader()
  const limit = 16 << 20
  let data = new Uint8Array(0)
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return data.subarray(0, size)
      const end = size + value.byteLength
      if (end > limit) throw new Error("Loader response exceeds 16 MiB")
      if (end > data.length) {
        const next = new Uint8Array(Math.min(limit, Math.max(end, data.length * 2)))
        next.set(data)
        data = next
      }
      data.set(value, size)
      size = end
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}
