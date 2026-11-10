import type { Stats } from "node:fs"
import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync, watch } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"

export const desktopInputRoots = [
  "src/native",
  "widgetkit",
  "src/reader",
  "scripts",
  "src/internal/protocol",
  "src/assets/tray.svg",
  "../../packages/ui/src/assets/brand",
  "../daemon",
  "../cli",
  "../web/public/insights",
  "../../skills/newsnext-sdk",
  ...["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"].map(name => `../../packages/${name}/src`),
]

const macOSBuildInputRoots = ["../../bun.lock", "../../package.json", "../../packages/ui/src/styles/app.css", "../../packages/ui/LICENSE.boring-avatars", "../../packages/internal-contracts/src", "../../packages/shared/src"]

export const macOSDesktopInputRoots = [...new Set([
  "src",
  "go.mod",
  "go.sum",
  "mygo.config.ts",
  "package.json",
  ...macOSBuildInputRoots,
  ...desktopInputRoots.filter(path => !path.startsWith("src/")),
])]

export function watchDesktopInput(directory: string, root: string, onChange: (change: "full" | "runtime") => void) {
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
          if (!desktopInputChange(root, child)) continue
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
    const change = desktopInputChange(root, path)
    if (!change) return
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
    if (previous.size !== inputs.files.size || [...previous].some(([path, signature]) => inputs.files.get(path) !== signature)) onChange(change)
  })
}

export function desktopInputChange(root: string, filename: string): "full" | "runtime" | undefined {
  const path = filename.replaceAll("\\", "/")
  if ((root === "scripts" && (path === "verify" || path.startsWith("verify/")))
    || ((root === "../daemon" || root === "../cli") && /^(?:dev|build)(?:\/|$)/.test(path))) {
    return
  }
  if (/(?:^|\/)(?:Tests|\.build|\.swiftpm|dist|artifacts|coverage|node_modules|\.git|\.cache|\.generated|\.mygo|\.DS_Store|test|testdata)(?:\/|$)/.test(path)
    || /\.gen\.|\.tsbuildinfo$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:~|\.(?:sw[opx]|tmp|log|bak))$/.test(path)) {
    return
  }

  return ["src", "go.mod", "go.sum", "mygo.config.ts", "package.json", "scripts", "src/native", "widgetkit", "src/assets/tray.svg", ...macOSBuildInputRoots].includes(root) || root.includes("assets/brand")
    ? "full"
    : "runtime"
}
