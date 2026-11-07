import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { refreshDmgChecksum } from "./dmg-installer.ts"

it("updates only the branded installer's checksum and preserves the update archive", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-dmg-"))
  try {
    const image = join(directory, "newsnext-1.0.0-arm64.dmg")
    const checksums = join(directory, "SHA256SUMS")
    const archive = `${"a".repeat(64)}  newsnext-1.0.0-darwin-arm64.tar.gz`
    await writeFile(image, "branded installer")
    await refreshDmgChecksum(image, checksums)
    await expect(readFile(checksums)).rejects.toMatchObject({ code: "ENOENT" })
    await writeFile(checksums, `${"b".repeat(64)}  newsnext-1.0.0-arm64.dmg\n${archive}\n`)
    await refreshDmgChecksum(image, checksums)
    const hash = createHash("sha256").update("branded installer").digest("hex")
    expect(await readFile(checksums, "utf8")).toBe(`${hash}  newsnext-1.0.0-arm64.dmg\n${archive}\n`)
    await refreshDmgChecksum(image, checksums)
    expect((await readFile(checksums, "utf8")).match(/\.dmg/g)).toHaveLength(1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
