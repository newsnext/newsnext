import { mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"

// Producers build privately on the destination filesystem. A failed build never
// touches the previous artifact; a failed publication restores it. The caller owns
// ordering between producers and consumers of these complete directories.
export async function buildDirectory(destination: string, build: (directory: string) => Promise<void>): Promise<string> {
  const output = resolve(destination)
  const staging = join(dirname(output), ".cache/build")
  await mkdir(staging, { recursive: true })
  const work = await mkdtemp(join(staging, `${basename(output)}-`))
  const prepared = join(work, "prepared")
  const previous = join(work, "previous")
  let retired = false
  let cleanup = true
  try {
    await mkdir(prepared)
    await build(prepared)
    try {
      await rename(output, previous)
      retired = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    try {
      await rename(prepared, output)
    } catch (error) {
      if (retired) {
        try {
          await rename(previous, output)
        } catch (restoreError) {
          cleanup = false
          throw new AggregateError([error, restoreError], `Build publication recovery failed; retained artifacts in ${work}`)
        }
      }
      throw error
    }
    return output
  } finally {
    if (cleanup) await rm(work, { recursive: true, force: true })
  }
}
