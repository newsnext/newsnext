import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { Database } from "../src/database/index.ts"
import { snapshotDatabase } from "../src/snapshot.ts"

it("snapshot includes committed WAL data, preserves source and refuses overwrite", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-js-copy-"))
  const source = join(root, "source", "newsnext.history.db")
  const target = join(root, "copy", "newsnext.history.db")
  const db = await Database.open(source, { create: true })
  const paths = [source, `${source}-wal`, join(root, "source", "newsnext.cache.db"), join(root, "source", "newsnext.cache.db-wal")]
  const digest = async (path: string) => {
    try {
      return createHash("sha256").update(await readFile(path)).digest("hex")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }
  }
  try {
    await db.retain("worker", { fetchedAt: 1000, params: {}, result: { items: [{ url: "a", title: "新闻" }], source: { id: "test:feed", version: 1 } } })
    await db.putCache("test", [{ key: "key", value: "from WAL" }])
    const before = await Promise.all(paths.map(digest))
    const copied = await snapshotDatabase(source, target)
    expect.assert(copied.files.some(file => file.source.endsWith("-wal")))
    const reopened = await Database.open(target, { readonly: true })
    try {
      expect((await reopened.query({ type: "datasets" })).datasets).toHaveLength(1)
      expect((await reopened.getCache("test", ["key"])).entries.key!.value).toBe("from WAL")
    } finally {
      await reopened.close()
    }
    expect(await Promise.all(paths.map(digest))).toStrictEqual(before)
    await expect(snapshotDatabase(source, target)).rejects.toThrow(/already exists/)
    await expect(snapshotDatabase(source, source)).rejects.toThrow(/differ/)
  } finally {
    await db.close()
    await rm(root, { recursive: true, force: true })
  }
})
