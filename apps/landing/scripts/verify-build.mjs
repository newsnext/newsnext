import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { createTestHarness } from "wrangler"

const harness = createTestHarness({
  root: fileURLToPath(new URL("../", import.meta.url)),
  workers: [{ configPath: "./dist/server/wrangler.json" }],
})

try {
  await harness.listen()
  for (const path of ["/", "/privacy", "/support"]) {
    const response = await harness.fetch(`https://newsnext.app${path}`)
    const html = await response.text()
    assert.equal(response.status, 200, `${path}: ${JSON.stringify(harness.getLogs())}`)
    assert.match(html, /<html(?:\s|>)/i)
    assert.match(html, /NewsNext/)
  }
} finally {
  await harness.close()
}
