import type { Stats } from "node:fs"
import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync, watch } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"

export const desktopInputRoots = [
  "native",
  "reader",
  "scripts",
  "internal/app/assets/tray.svg",
  "../../packages/ui/src/assets/brand",
  "../daemon",
  "../cli",
  "../web",
  ...["ui", "primitives", "cmdk"].map(name => `../../packages/${name}/src`),
  "../../skills/newsnext-sdk",
  "../../bun.lock",
  "../../package.json",
  "../../turbo.json",
  "../../scripts/check-runtime.ts",
  "../../packages/build-tools/src",
  "package.json",
  ...["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"].map(name => `../../packages/${name}/src`),
]

export function desktopArtifactTasks(root: string, paths: string[]): string[] {
  if (root === "native") return ["@newsnext/desktop#build:native"]
  if (root === "reader") return ["@newsnext/desktop#build:reader"]
  if (root === "internal/app/assets/tray.svg" || root === "../../packages/ui/src/assets/brand") return ["@newsnext/desktop#build:assets"]
  if (root === "../web" || /^\.\.\/\.\.\/packages\/(?:ui|primitives|cmdk)\/src$/.test(root)) return ["@newsnext/web#build"]
  if (root === "../cli" || root === "../../skills/newsnext-sdk") return ["@newsnext/cli#build"]
  if (root === "../daemon") return ["@newsnext/daemon#build"]
  if (/^\.\.\/\.\.\/packages\/(?:application|date-parser|sdk|shared|source-engine)\/src$/.test(root)) return ["@newsnext/daemon#build", "@newsnext/web#build"]
  if (root === "../../packages/internal-contracts/src") return ["@newsnext/daemon#build", "@newsnext/cli#build", "@newsnext/web#build"]
  if (root === "scripts") {
    const owners: Record<string, string> = {
      "build/reader-bundle.ts": "@newsnext/desktop#build:reader",
      "build/native-library.ts": "@newsnext/desktop#build:native",
      "build/app-icons.ts": "@newsnext/desktop#build:assets",
    }
    if (paths.length && paths.every(path => owners[path])) return [...new Set(paths.map(path => owners[path]!))]
  }
  return ["@newsnext/desktop#artifacts"]
}

export function watchDesktopInput(directory: string, root: string, onChange: (paths: string[]) => void) {
  const watchedPath = resolve(directory, root)
  const watchesDirectory = statSync(watchedPath).isDirectory()
  function fileSignature(path: string): string | undefined {
    try {
      const info = lstatSync(path, { throwIfNoEntry: false })
      if (info?.isSymbolicLink()) return `link:${readlinkSync(path)}`
      if (info?.isFile()) return `${info.mode & 0o777}:${createHash("sha256").update(readFileSync(path)).digest("hex")}`
    } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
    }
  }
  function snapshot() {
    const directories = new Map<string, Stats>()
    const files = new Map<string, string>()
    function readDirectory(path: string, filename: string): void {
      try {
        directories.set(path, statSync(path))
        for (const entry of readdirSync(path, { withFileTypes: true })) {
          const child = join(filename, entry.name)
          if (!isDesktopInput(root, child)) continue
          const input = join(path, entry.name)
          if (entry.isDirectory()) {
            readDirectory(input, child)
          } else {
            const signature = fileSignature(input)
            if (signature !== undefined) files.set(input, signature)
          }
        }
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        directories.delete(path)
      }
    }
    if (watchesDirectory) {
      readDirectory(watchedPath, "")
    } else {
      const signature = fileSignature(watchedPath)
      if (signature !== undefined) files.set(watchedPath, signature)
    }
    return { directories, files }
  }
  let inputs = snapshot()
  // Watch the parent of a single file so atomic editor saves cannot detach it.
  return watch(watchesDirectory ? watchedPath : dirname(watchedPath), { recursive: true }, (_event, filename) => {
    const path = String(filename ?? "")
    if (!watchesDirectory && filename != null && path !== basename(watchedPath)) return
    if (!isDesktopInput(root, path)) return
    const input = watchesDirectory ? resolve(watchedPath, path) : watchedPath
    const current = statSync(input, { throwIfNoEntry: false })
    if (filename != null && watchesDirectory) {
      if (current?.isDirectory()) {
        const previous = inputs.directories.get(input)
        // Asset copies can notify unchanged source directories. Avoid rescanning
        // them; membership changes still require comparing the actual files.
        if (previous && previous.dev === current.dev && previous.ino === current.ino
          && previous.mtimeMs === current.mtimeMs && previous.ctimeMs === current.ctimeMs) {
          return
        }
      }
    }
    if (!current?.isDirectory() && !inputs.directories.has(input) && inputs.files.get(input) === fileSignature(input)) return
    const previous = inputs.files
    inputs = snapshot()
    const changed = [...new Set([...previous.keys(), ...inputs.files.keys()])]
      .filter(path => previous.get(path) !== inputs.files.get(path))
    if (changed.length) onChange(changed.map(path => watchesDirectory ? relative(watchedPath, path).replaceAll("\\", "/") : ""))
  })
}

export function isDesktopInput(root: string, filename: string): boolean {
  const path = filename.replaceAll("\\", "/")
  // Checked-in bindings are frontend build inputs, including MyGo regeneration.
  if (root === "../web" && path === "src/lib/mygo.gen.ts") return true
  // SDK skill Markdown is shipped with the CLI; ordinary documentation is not.
  if (root !== "../../skills/newsnext-sdk" && /\.md$/i.test(path)) return false
  if ((root === "scripts" && (path === "verify" || path.startsWith("verify/") || path === "widgetkit" || path.startsWith("widgetkit/") || path === "build/widget-library.ts"))
    || ((root === "../daemon" || root === "../cli") && /^(?:dev|build)(?:\/|$)/.test(path))) {
    return false
  }
  if (/(?:^|\/)(?:Tests|\.build[^/]*|\.swiftpm|dist[^/]*|artifacts|coverage|node_modules|\.git|\.cache|\.generated|\.mygo|\.DS_Store|test|testdata)(?:\/|$)/.test(path)
    || /\.gen\.|\.tsbuildinfo$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:~|\.(?:sw[opx]|tmp|log|bak))$/.test(path)) {
    return false
  }

  return true
}
