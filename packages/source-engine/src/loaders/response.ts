import { readBoundedBody } from "@newsnext/shared/response-body"

// Drain the callback's own Response while its VM and network lease are alive.
// This also handles synthesized responses, streams and non-UTF-8 byte sequences.
export async function readLoaderBytes(result: Response) {
  if (!result.body) return new Uint8Array()
  const bytes = await readBoundedBody(result.body, 16 << 20)
  if (!bytes) throw new Error("Loader response exceeds 16 MiB")
  return bytes
}
