import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { installDevelopmentApp } from "./macos-app"

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "newsnext-signed-dev-"))
  const source = join(root, "build/NewsNext Dev.app")
  const destination = join(root, "Applications/NewsNext Dev.app")
  for (const [directory, content] of [[source, "new"], [destination, "old"]]) {
    await mkdir(join(directory, "Contents"), { recursive: true })
    await writeFile(join(directory, "Contents/payload"), content)
  }
  const run = vi.fn(async (args: string[]): Promise<string> => args[0] === "plutil" ? "app.newsnext.desktop.dev\n" : "")
  return { root, source, destination, run, cleanup: () => rm(root, { recursive: true, force: true }) }
}

describe("signed development App installation", () => {
  it("copies and verifies a complete bundle before replacing and registering the stable path", async () => {
    const { root, source, destination, run, cleanup } = await fixture()
    try {
      expect(await installDevelopmentApp(source, destination, "app.newsnext.desktop.dev", run)).toBe(join(destination, "Contents/MacOS/NewsNext Dev"))
      expect(await readFile(join(destination, "Contents/payload"), "utf8")).toBe("new")
      expect(await readFile(join(source, "Contents/payload"), "utf8")).toBe("new")
      expect(run.mock.calls.some(([args]) => args[0] === "codesign")).toBe(true)
      expect(run.mock.lastCall?.[0].slice(-2)).toEqual(["-f", destination])
      expect(await readdir(join(root, "Applications"))).toEqual(["NewsNext Dev.app"])
    } finally {
      await cleanup()
    }
  })

  it.each(["signature", "registration"])("preserves the previous bundle after a %s failure", async (failure) => {
    const { source, destination, run, cleanup } = await fixture()
    let failed = false
    run.mockImplementation(async (args) => {
      if (!failed && ((failure === "signature" && args[0] === "codesign") || (failure === "registration" && args.includes("-f")))) {
        failed = true
        throw new Error(failure)
      }
      return args[0] === "plutil" ? "app.newsnext.desktop.dev\n" : ""
    })
    try {
      await expect(installDevelopmentApp(source, destination, "app.newsnext.desktop.dev", run)).rejects.toThrow(failure)
      expect(await readFile(join(destination, "Contents/payload"), "utf8")).toBe("old")
    } finally {
      await cleanup()
    }
  })

  it("rejects a foreign bundle or symlink destination before modifying it", async () => {
    const { root, source, destination, run, cleanup } = await fixture()
    try {
      run.mockResolvedValueOnce("app.newsnext.desktop.dev").mockResolvedValueOnce("unrelated.app")
      await expect(installDevelopmentApp(source, destination, "app.newsnext.desktop.dev", run)).rejects.toThrow("different bundle identifier")
      expect(await readFile(join(destination, "Contents/payload"), "utf8")).toBe("old")
      const linked = join(root, "linked.app")
      await symlink(destination, linked, "dir")
      await expect(installDevelopmentApp(source, linked, "app.newsnext.desktop.dev", run)).rejects.toThrow("must be a directory")
    } finally {
      await cleanup()
    }
  })
})
