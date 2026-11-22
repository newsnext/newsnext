import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, it } from "bun:test"
import { buildDirectory } from "./directory"

it("publishes a complete replacement and preserves executable modes and relative symlinks", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-artifacts-"))
  const output = join(root, "dist")
  try {
    await mkdir(output)
    await writeFile(join(output, "obsolete"), "old")
    await buildDirectory(output, async (directory) => {
      expect(dirname(dirname(directory))).toBe(join(root, ".cache/build"))
      expect(await readFile(join(output, "obsolete"), "utf8")).toBe("old")
      await writeFile(join(directory, "binary"), "complete")
      await chmod(join(directory, "binary"), 0o755)
      await symlink("binary", join(directory, "alias"))
    })
    expect((await readdir(root)).sort()).toEqual([".cache", "dist"])
    expect(await readdir(join(root, ".cache/build"))).toEqual([])
    expect((await readdir(output)).sort()).toEqual(["alias", "binary"])
    expect(await readFile(join(output, "alias"), "utf8")).toBe("complete")
    expect(await readlink(join(output, "alias"))).toBe("binary")
    expect((await lstat(join(output, "binary"))).mode & 0o777).toBe(0o755)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.each(["compile", "publication"])("retains the last complete artifact after a %s failure", async (failure) => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-artifacts-"))
  const output = join(root, "dist")
  try {
    await mkdir(output)
    await writeFile(join(output, "binary"), "good")
    await expect(buildDirectory(output, async (directory) => {
      await writeFile(join(directory, "binary"), "incomplete")
      if (failure === "compile") throw new Error("compile failed")
      await rm(directory, { recursive: true })
    })).rejects.toThrow()
    expect(await readFile(join(output, "binary"), "utf8")).toBe("good")
    expect((await readdir(root)).sort()).toEqual([".cache", "dist"])
    expect(await readdir(join(root, ".cache/build"))).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
