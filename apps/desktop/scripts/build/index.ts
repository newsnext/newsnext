import { $ } from "bun"
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import process from "node:process"
import config from "../../mygo.config.ts"
import { packageWidgets } from "../widgetkit/build"
import { customizeDmg } from "./dmg-installer"
import { writeMacUpdate } from "./macos-update"

const skipDmg = process.argv.slice(2).includes("--skip-dmg")
if (process.argv.slice(2).some(value => value !== "--skip-dmg")) throw new Error("Unknown desktop packaging argument")
const root = resolve(import.meta.dirname, "../..")
const { out, name, slug, version } = config
if (!out || !name || !slug || !version) throw new Error("Desktop packaging requires explicit output, name, slug and version")
if (process.platform !== "darwin") {
  await $`mygo build ${skipDmg ? ["-skip-dmg"] : []}`.cwd(root)
} else {
  const output = resolve(root, out)
  await mkdir(output, { recursive: true })
  const work = await mkdtemp(join(output, ".package-"))
  try {
    // MyGo's output is a private intermediate, never a delivered App. Xcode
    // owns final assembly, provisioning and signing before creating artifacts.
    await $`mygo build -skip-dmg`.cwd(root).env({ ...process.env, NEWSNEXT_DESKTOP_STAGING: join(work, "mygo"), MYGO_UPDATER_PRIVATE_KEY: "" })
    const architecture = process.arch === "x64" ? "amd64" : process.arch
    const target = `darwin-${architecture}`
    const application = await packageWidgets(join(work, "mygo", target, `${name}.app`), join(work, "xcode"))
    await $`codesign --verify --deep --strict ${application}`
    const directory = join(work, target)
    await mkdir(directory)
    const deliveredApp = join(directory, `${name}.app`)
    await cp(application, deliveredApp, { recursive: true, verbatimSymlinks: true })
    if (!skipDmg) await customizeDmg(join(directory, `${slug}-${version}-${architecture}.dmg`), `${name}.app`, config.macos)
    await writeMacUpdate(config, directory, target, deliveredApp)
    // Publish completed artifacts together. No signed bundle is modified.
    await rm(join(output, target), { recursive: true, force: true })
    await rename(directory, join(output, target))
    const checksums: string[] = []
    for await (const entry of new Bun.Glob("*/*").scan({ cwd: output, onlyFiles: true })) {
      if (!/\.(?:dmg|tar\.gz|json)$/.test(entry)) continue
      const hash = createHash("sha256")
      for await (const chunk of Bun.file(join(output, entry)).stream()) hash.update(chunk)
      checksums.push(`${hash.digest("hex")}  ${basename(entry)}`)
    }
    await writeFile(join(output, "SHA256SUMS"), `${checksums.sort().join("\n")}\n`)
    console.log(`Packaged ${join(output, target, `${name}.app`)}`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
