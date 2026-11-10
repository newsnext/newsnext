import { createHash, randomUUID } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { desktopInputChange, macOSDesktopInputRoots } from "./watched-inputs"

interface InputFingerprint { native: string, runtime: string }
interface BuildRecord extends InputFingerprint { version: 1, application: string }

function fingerprintTree(path: string, accept: (name: string) => boolean = () => true): string | undefined {
  if (!lstatSync(path, { throwIfNoEntry: false })) return
  const hash = createHash("sha256")
  function visit(path: string, name: string): void {
    if (!accept(name)) return
    const info = lstatSync(path)
    hash.update(JSON.stringify([name, info.mode & 0o777]))
    if (info.isSymbolicLink()) {
      hash.update(`link:${readlinkSync(path)}`)
    } else if (info.isDirectory()) {
      for (const entry of readdirSync(path).sort()) visit(join(path, entry), name ? `${name}/${entry}` : entry)
    } else if (info.isFile()) {
      hash.update(readFileSync(path))
    }
  }
  visit(path, "")
  return hash.digest("hex")
}

export function developmentInputFingerprint(root: string, context: string, roots = macOSDesktopInputRoots): InputFingerprint {
  const native = createHash("sha256").update(context)
  const runtime = createHash("sha256")
  for (const input of [...roots].sort()) {
    const digest = fingerprintTree(resolve(root, input), name => desktopInputChange(input, name) !== undefined)
    const hash = desktopInputChange(input, "") === "full" ? native : runtime
    hash.update(JSON.stringify([input, digest ?? "missing"]))
  }
  return { native: native.digest("hex"), runtime: runtime.digest("hex") }
}

// The cache describes completed signed artifacts, never a running process or user
// data. Source contents and artifact contents must both match before reuse.
export function createCachedDevelopmentBuild(options: {
  application: string
  destination: string
  cache: string
  inputs: () => Promise<InputFingerprint> | InputFingerprint
  build: (change: "full" | "runtime") => Promise<void>
  verify: (application: string) => Promise<void>
  install: (application: string) => Promise<string>
  log: (message: string) => void
}) {
  let prepared: string | undefined

  async function verified(application: string): Promise<boolean> {
    try {
      await options.verify(application)
      return true
    } catch {
      return false
    }
  }

  return {
    async prepare(): Promise<string> {
      prepared = undefined
      const inputs = await options.inputs()
      let record: BuildRecord | undefined
      try {
        const candidate = JSON.parse(await readFile(options.cache, "utf8")) as Partial<BuildRecord>
        if (candidate && candidate.version === 1 && [candidate.native, candidate.runtime, candidate.application].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value))) record = candidate as BuildRecord
      } catch (error) {
        if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
      const cached = record?.native === inputs.native
        && record.application === fingerprintTree(options.application)
        && await verified(options.application)
        ? record
        : undefined
      if (cached && cached.runtime === inputs.runtime) {
        options.log("Reusing signed development App; no build required")
        prepared = cached.application
        return options.application
      }
      const change = cached ? "runtime" : "full"
      options.log(change === "runtime" ? "Updating runtime resources; reusing the compiled shell and WidgetKit extension" : "Building signed development App with WidgetKit")
      await options.build(change)
      await options.verify(options.application)
      prepared = fingerprintTree(options.application)
      if (!prepared) throw new Error("The development build did not produce an App")
      const next: BuildRecord = { version: 1, ...inputs, application: prepared }
      await mkdir(dirname(options.cache), { recursive: true })
      const temporary = `${options.cache}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, JSON.stringify(next), { mode: 0o600 })
        await rename(temporary, options.cache)
      } finally {
        await rm(temporary, { force: true })
      }
      return options.application
    },
    async install(application: string): Promise<string> {
      if (!prepared || application !== options.application) throw new Error("Prepare the development App before installation")
      if (fingerprintTree(options.destination) === prepared && await verified(options.destination)) {
        options.log("Reusing installed development App")
        return join(options.destination, "Contents/MacOS", basename(options.destination, ".app"))
      }
      return options.install(application)
    },
  }
}
