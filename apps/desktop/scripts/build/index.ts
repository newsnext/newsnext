import { $ } from "bun"
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { binaryPath } from "mygo-cli"
import config from "../../mygo.config.ts"
import { packageWidgets } from "../widgetkit/build"
import { checkNativeBindings, checkWebBindings } from "./bindings"
import { generatedDirectory, packaged } from "./build-context"
import { customizeDmg } from "./dmg-installer"
import { writeMacUpdate } from "./macos-update"

const skipDmg = process.argv.slice(2).includes("--skip-dmg")
if (process.argv.slice(2).some(value => value !== "--skip-dmg")) throw new Error("Unknown desktop packaging argument")
if (!packaged) throw new Error("Select a desktop packaging mode; daily development uses mygo dev")
const root = resolve(import.meta.dirname, "../..")
const mygo = binaryPath()
const { out, name, slug, version } = config
// MyGo writes Go locale accessors before it builds. Reject stale checked-in
// contracts before preparing resources or allowing that generation to run.
await checkNativeBindings()
await $`bun scripts/build/prepare-resources.ts`.cwd(root)
if (!out || !name || !slug || !version) throw new Error("Desktop packaging requires explicit output, name, slug and version")
if (process.platform !== "darwin") {
  await $`${mygo} build -skip-build-command ${skipDmg ? ["-skip-dmg"] : []}`.cwd(root).env({ ...process.env, NEWSNEXT_DESKTOP_BINDINGS: join(root, generatedDirectory, "mygo.gen.ts") })
  await checkWebBindings(join(root, generatedDirectory))
} else {
  const output = resolve(root, out)
  await mkdir(output, { recursive: true })
  const work = await mkdtemp(join(output, ".package-"))
  try {
    // MyGo's output is a private intermediate, never a delivered App. Xcode
    // owns final assembly, provisioning and signing before creating artifacts.
    const architecture = process.arch === "x64" ? "amd64" : process.arch
    const target = `darwin-${architecture}`
    const directory = join(work, target)
    await mkdir(directory)
    const deliveredApp = join(directory, `${name}.app`)
    await $`${mygo} build -skip-build-command -skip-dmg`.cwd(root).env({ ...process.env, NEWSNEXT_DESKTOP_STAGING: join(work, "mygo"), NEWSNEXT_DESKTOP_BINDINGS: join(work, "mygo.gen.ts"), MYGO_UPDATER_PRIVATE_KEY: "" })
    await checkWebBindings(work)
    const application = await packageWidgets(join(work, "mygo", target, `${name}.app`), join(work, "xcode"))
    await cp(application, deliveredApp, { recursive: true, verbatimSymlinks: true })
    await $`codesign --verify --deep --strict ${deliveredApp}`
    if (!skipDmg) await customizeDmg(join(directory, `${slug}-${version}-${architecture}.dmg`), `${name}.app`, config.macos)
    await writeMacUpdate(config, directory, target, deliveredApp)
    // Publish completed artifacts together. No signed bundle is modified.
    await buildDirectory(join(output, target), prepared => cp(directory, prepared, { recursive: true, verbatimSymlinks: true }))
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
