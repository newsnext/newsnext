import assert from "node:assert/strict"
import { preview } from "vite"

const server = await preview({
  preview: { host: "127.0.0.1", port: 0 },
})
try {
  const origin = server.resolvedUrls.local[0]
  for (const path of ["/", "/privacy", "/support"]) {
    const response = await fetch(new URL(path, origin))
    const html = await response.text()
    assert.equal(response.status, 200, path)
    assert.match(html, /<html(?:\s|>)/i)
    assert.match(html, /NewsNext/)
  }
} finally {
  await server.close()
}
