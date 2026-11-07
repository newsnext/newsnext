import { randomUUID } from "node:crypto"
import { chmod, copyFile, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink } from "node:fs/promises"
import { join } from "node:path"

// Keep published paths available while MyGo snapshots them. A clean startup or
// packaged build removes retired files; development updates never remove them.
export async function publishResources(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const input = join(source, entry.name)
    const output = join(destination, entry.name)
    if (entry.isDirectory()) {
      await publishResources(input, output)
      continue
    }
    const temporary = join(destination, `.newsnext-${randomUUID()}`)
    try {
      if (entry.isSymbolicLink()) {
        const target = await readlink(input)
        if (await readlink(output).catch(() => undefined) === target) continue
        await symlink(target, temporary)
      } else {
        const contents = await readFile(input)
        const previous = await readFile(output).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        })
        const mode = (await lstat(input)).mode & 0o777
        if (previous?.equals(contents) && ((await lstat(output)).mode & 0o777) === mode) continue
        await copyFile(input, temporary)
        await chmod(temporary, mode)
      }
      await rename(temporary, output)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}
