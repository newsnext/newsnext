import { $ } from "bun"
import { createHash } from "node:crypto"
import { mkdir, mkdtempDisposable, rename, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/tooling/directory"
import { binaryPath } from "mygo-cli"
import config from "../../mygo.config.ts"
import { packaged, production, verification } from "./build-context"
import { customizeDmg } from "./dmg-installer"
import { macOSSigning } from "./macos-signing"

if (process.argv.length > 2) throw new Error("Desktop packaging accepts no arguments")
if (!packaged) throw new Error("Select a desktop packaging mode; daily development uses mygo dev")
const root = resolve(import.meta.dirname, "../..")
const mygo = binaryPath()
const { out, name, slug, version } = config
// MyGo writes Go locale accessors before it builds. Reject stale checked-in
// contracts before preparing resources or allowing that generation to run.
await $`${mygo} i18n check -generated`.cwd(root)
await $`bun scripts/build/prepare-resources.ts`.cwd(root)
if (!out || !name || !slug || !version) throw new Error("Desktop packaging requires explicit output, name, slug and version")
if (process.platform !== "darwin") {
  await $`${mygo} build -skip-build-command ${verification ? ["-skip-dmg"] : []}`.cwd(root)
} else {
  const output = resolve(root, out)
  const architecture = process.arch === "x64" ? "amd64" : process.arch
  const target = `darwin-${architecture}`
  const appName = `${name}.app`
  const dmgName = `${slug}-${version}-${architecture}.dmg`
  const identities = await $`security find-identity -v -p codesigning`.text()
  const signing = macOSSigning(identities, production, process.env)
  const staging = join(output, ".cache/build")
  await mkdir(staging, { recursive: true })
  await using work = await mkdtempDisposable(join(staging, "package-"))
  const directory = join(work.path, target)
  await $`${mygo} build -skip-build-command -skip-dmg -o ${work.path} -sign ${signing.identity}`.cwd(root)
  await $`codesign --verify --deep --strict ${join(directory, appName)}`
  if (!verification) await customizeDmg(join(directory, dmgName), appName, signing)
  await buildDirectory(join(output, target), prepared => rename(directory, prepared))
  const checksums: string[] = []
  for await (const entry of new Bun.Glob("*/*").scan({ cwd: output, onlyFiles: true })) {
    if (!/\.(?:dmg|tar\.gz|json|sh)$/.test(entry)) continue
    const hash = createHash("sha256")
    for await (const chunk of Bun.file(join(output, entry)).stream()) hash.update(chunk)
    checksums.push(`${hash.digest("hex")}  ${basename(entry)}`)
  }
  await writeFile(join(output, "SHA256SUMS"), `${checksums.sort().join("\n")}\n`)
  console.log(`Packaged ${join(output, target, verification ? appName : dmgName)}`)
}
