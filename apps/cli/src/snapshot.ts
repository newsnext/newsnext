import { createHash } from "node:crypto"
import { constants, createReadStream } from "node:fs"
import { copyFile, link, mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { cachePath } from "./database/index.ts"

async function hash(path: string): Promise<string | null> {
  try {
    await stat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
  const digest = createHash("sha256")
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest("hex")
}
export async function snapshotDatabase(source: string, target: string) {
  const sourcePath = await realpath(source)
  await mkdir(dirname(target), { recursive: true })
  const targetPath = join(await realpath(dirname(target)), basename(target))
  if (sourcePath === targetPath) throw new Error("Snapshot destination must differ from source")
  const files = [sourcePath, `${sourcePath}-wal`, cachePath(sourcePath), `${cachePath(sourcePath)}-wal`]
  const destinations = [targetPath, `${targetPath}-wal`, cachePath(targetPath), `${cachePath(targetPath)}-wal`]
  for (const path of destinations) {
    try {
      await stat(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }
    throw new Error(`Snapshot destination already exists: ${path}`)
  }
  const temporary = await mkdtemp(join(dirname(targetPath), ".snapshot-"))
  const published: string[] = []
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      // Include WAL and require identical hashes before, after, and in the copy.
      // If the daemon writes/checkpoints during the copy, discard and retry.
      const before = await Promise.all(files.map(hash))
      if (!before[0]) throw new Error("Source history database disappeared")
      const copies = files.map((_, index) => join(temporary, `file-${index}`))
      for (const [index, path] of files.entries()) {
        if (before[index] !== null) await copyFile(path, copies[index]!, constants.COPYFILE_FICLONE)
      }
      const after = await Promise.all(files.map(hash))
      const copied = await Promise.all(copies.map(hash))
      if (before.some((digest, i) => digest !== after[i] || digest !== copied[i])) {
        for (const path of copies) await rm(path, { force: true })
        continue
      }
      for (const [index, path] of copies.entries()) {
        if (before[index] !== null) {
        // Hard-link publication is atomic and fails if the destination exists.
        // The temporary directory is on the same filesystem as the destination.
          await link(path, destinations[index]!)
          published.push(destinations[index]!)
        }
      }
      return { source: sourcePath, target: resolve(targetPath), attempts: attempt, files: files.filter((_, i) => before[i] !== null).map(path => ({ source: path, sha256: before[files.indexOf(path)] })) }
    }
    throw new Error("Database changed during every snapshot attempt; retry when collection is idle")
  } catch (error) {
    for (const path of published) await rm(path, { force: true })
    throw error
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
