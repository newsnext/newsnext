import { join, resolve } from "node:path"
import process from "node:process"
import config from "../mygo.config.ts"
import { customizeDmg, refreshDmgChecksum } from "./dmg.ts"

if (process.argv.length > 2) throw new Error("Desktop packaging accepts no arguments")
const root = resolve(import.meta.dirname, "..")
const { out, name, slug, version } = config
if (!out || !name || !slug || !version) throw new Error("Desktop packaging requires explicit output, name, slug and version")
const child = Bun.spawn(["mygo", "build"], { cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
if (await child.exited !== 0) throw new Error("Desktop build failed")

if (process.platform === "darwin") {
  const architecture = process.arch === "x64" ? "amd64" : process.arch
  const output = resolve(root, out)
  const directory = join(output, `darwin-${architecture}`)
  const image = join(directory, `${slug}-${version}-${architecture}.dmg`)
  await customizeDmg(image, `${name}.app`, config.macos)
  await refreshDmgChecksum(image, join(output, "SHA256SUMS"))
}
