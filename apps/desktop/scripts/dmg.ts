import { access, mkdir, mkdtemp, readdir, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import config from "../electrobun.config"

// Ship the complete app instead of Electrobun's self-extracting installer.
if (process.platform === "darwin") {
  const root = resolve(import.meta.dirname, "..")
  const { name } = config.app
  const app = join(root, "build", `stable-macos-${process.arch}`, `${name}.app`)
  const artifacts = join(root, "artifacts")
  const staging = await mkdtemp(join(tmpdir(), "newsnext-dmg-"))
  try {
    const contents = join(staging, "contents")
    await mkdir(contents)
    // Stable builds wrap the app even when Electrobun's DMG creation is disabled.
    const resources = join(app, "Contents", "Resources")
    const archives = (await readdir(resources)).filter(file => file.endsWith(".tar.zst"))
    if (archives.length !== 1) throw new Error("Expected one packaged application archive")
    const extraction = Bun.spawn(["tar", "-xf", join(resources, archives[0]!), "-C", contents], { stdout: "inherit", stderr: "inherit" })
    if (await extraction.exited !== 0) throw new Error("Failed to unpack the application for distribution")
    await access(join(contents, `${name}.app`, "Contents", "MacOS", "bun"))
    await symlink("/Applications", join(contents, "Applications"))
    const image = join(staging, `${name}.dmg`)
    const child = Bun.spawn(["hdiutil", "create", "-volname", name, "-srcfolder", contents, "-format", "UDZO", image], { stdout: "inherit", stderr: "inherit" })
    if (await child.exited !== 0) throw new Error("Failed to create the application DMG")
    await mkdir(artifacts, { recursive: true })
    await rename(image, join(artifacts, `macos-${process.arch}-${name}.dmg`))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
