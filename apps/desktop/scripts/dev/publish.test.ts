import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "bun:test"
import { applyDaemonBuild } from "./publish"

it("applies only new daemon builds and retries a failed restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-applied-build-"))
  const apply = vi.fn(async () => {})
  const pointer = (name: string) => JSON.stringify({ resources: join(directory, name) })
  const current = join(directory, "current.json")
  const applied = join(directory, "applied.json")
  try {
    await writeFile(current, pointer("snapshot-first"))
    await applyDaemonBuild(directory, apply)
    await applyDaemonBuild(directory, apply)
    expect(apply).toHaveBeenCalledTimes(1)
    await writeFile(current, pointer("snapshot-second"))
    apply.mockRejectedValueOnce(new Error("restart failed"))
    await expect(applyDaemonBuild(directory, apply)).rejects.toThrow("restart failed")
    expect(await readFile(applied, "utf8")).toBe(pointer("snapshot-first"))
    await applyDaemonBuild(directory, apply)
    expect(apply).toHaveBeenCalledTimes(3)
    expect(await readFile(applied, "utf8")).toBe(pointer("snapshot-second"))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
