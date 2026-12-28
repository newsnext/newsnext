import assert from "node:assert/strict"
import { access } from "node:fs/promises"
import { dirname, join } from "node:path"
import process from "node:process"

export async function verifyRuntime(runtime: string, root: string): Promise<void> {
  await access(runtime)
  await assert.rejects(() => access(join(dirname(runtime), process.platform === "win32" ? "bun.exe" : "bun")), { code: "ENOENT" })
  const cli = join(dirname(runtime), process.platform === "win32" ? "newsnext.exe" : "newsnext")
  const script = `
    const { createClient } = await import("@newsnext/sdk")
    const { hash, parseRss } = await import("@newsnext/sdk/source")
    const { Buffer } = await import("node:buffer")
    const filesystemDenied = await import("node:fs/promises").then(() => false, error => String(error).includes("unavailable in eval"))
    const encoder = new TextEncoder()
    const xml = new Uint8Array([
      ...encoder.encode('<?xml version="1.0" encoding="gb2312"?><rss><channel><item><title>'),
      0xd6, 0xd0, 0xce, 0xc4,
      ...encoder.encode("</title><link>https://example.test/item</link></item></channel></rss>"),
    ])
    return {
      text: Buffer.from("Go + moejs").toString(),
      filesystemDenied,
      hash: hash("test", "MD5"),
      sha: hash("test", "SHA-256"),
      sources: (await createClient().status()).sourceCount,
      computed: await new Function("return 42")(),
      decoded: parseRss(xml).items[0].title,
    }
  `
  const child = Bun.spawn([cli, "eval", script], { env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" })
  const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  assert.equal(code, 0, error)
  assert.deepEqual(JSON.parse(output), { text: "Go + moejs", filesystemDenied: true, hash: "098f6bcd4621d373cade4e832627b4f6", sha: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", sources: 0, computed: 42, decoded: "中文" })
  console.log("Packaged Go server, moejs SDK, module restrictions, Buffer, hashing and RSS decoding verified")
}
