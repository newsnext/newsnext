import type { Config } from "./config.ts"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { access, chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { promisify } from "node:util"
import extensionIdentity from "../../../extension-identity.json" with { type: "json" }

const exec = promisify(execFile)
export const browsers = ["chrome", "chromium", "edge", "firefox", "ego-lite", "dia", "arc", "quark"] as const
export type Browser = typeof browsers[number]
const mac = { "chrome": "Google/Chrome", "chromium": "Chromium", "edge": "Microsoft Edge", "firefox": "Mozilla", "ego-lite": "Citro Labs/ego lite", "dia": "Dia/User Data", "arc": "Arc/User Data", "quark": "Quark" }
const linux = { "chrome": ".config/google-chrome", "chromium": ".config/chromium", "edge": ".config/microsoft-edge", "firefox": ".mozilla", "ego-lite": "", "dia": "", "arc": "", "quark": "" }
const registry = { "chrome": "Google\\Chrome", "chromium": "Chromium", "edge": "Microsoft\\Edge", "firefox": "Mozilla", "ego-lite": "", "dia": "", "arc": "", "quark": "" }
export function validateHostName(hostName: string) {
  if (!/^app\.newsnext\.app\.host(?:\.[\w-]+)?$/.test(hostName)) throw new Error("Invalid Native Messaging host name")
  return hostName
}
export function manifestPath(browser: Browser, hostName: string, platform = process.platform, home = homedir()) {
  validateHostName(hostName)
  if (platform === "darwin") return join(home, "Library/Application Support", mac[browser], "NativeMessagingHosts", `${hostName}.json`)
  if (platform === "linux") {
    if (!linux[browser]) throw new Error(`${browser} is unsupported on Linux`)
    return join(home, linux[browser], browser === "firefox" ? "native-messaging-hosts" : "NativeMessagingHosts", `${hostName}.json`)
  }
  if (platform === "win32") {
    if (!registry[browser]) throw new Error(`${browser} is unsupported on Windows`)
    return join(process.env.LOCALAPPDATA ?? join(home, "AppData/Local"), "NewsNext", "NativeMessagingHosts", browser, `${hostName}.json`)
  }
  throw new Error(`Native Messaging is unsupported on ${platform}`)
}
export function nativeManifest(path: string, firefox = false, production = false, hostName = production ? "app.newsnext.app.host" : "app.newsnext.app.host.dev") {
  return { name: hostName, description: "NewsNext browser bridge", path, type: "stdio", ...(firefox ? { allowed_extensions: [production ? "app@newsnext.app" : "app-dev@newsnext.app"] } : { allowed_origins: [`chrome-extension://${extensionIdentity[production ? "production" : "development"].id}/`] }) }
}
const quoteShell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
export function launcherText(runtime: string, args: string[]) {
  return `#!/bin/sh\nexec ${[runtime, ...args].map(quoteShell).join(" ")} "$@"\n`
}
function quoteWindows(value: string) {
  return `"${value.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\+)$/, "$1$1")}"`
}
export async function installNative(config: Config, entrypoint: string, ipcName: string, options: { browsers?: string[], directory?: string, family?: string, production?: boolean, hostName?: string }) {
  const hostName = validateHostName(options.hostName ?? (options.production ? "app.newsnext.app.host" : "app.newsnext.app.host.dev"))
  const selected = [...new Set(options.browsers ?? [])]
  if (!selected.length && !options.directory) throw new Error(`Choose a browser (${browsers.join(", ")}) or use --current-dir`)
  for (const browser of selected) {
    if (!browsers.includes(browser as Browser)) throw new Error(`Unknown browser: ${browser}`)
  }
  const paths = options.directory ? [join(resolve(options.directory), `${hostName}.json`)] : selected.map(browser => manifestPath(browser as Browser, hostName))
  const directory = join(config.root, "runtime", "native-host", hostName)
  await mkdir(directory, { recursive: true })
  const args = [entrypoint, "native-host", "--db", config.database, "--config-dir", config.root, "--ipc-name", ipcName, ...(config.production ? ["--production"] : []), ...(config.create ? ["--create"] : []), ...(config.readonly ? ["--readonly"] : [])]
  let launcher: string
  if (process.platform === "win32") {
    const commandArgs = args.map(quoteWindows).join(" ")
    const literal = (value: string) => `@"${value.replaceAll("\"", "\"\"")}"`
    // The bridge does not use the browser's origin/manifest arguments.
    const source = `using System; using System.Diagnostics; public class NewsNextHost { public static int Main(string[] args) { var info = new ProcessStartInfo(${literal(process.execPath)}, ${literal(commandArgs)}); info.UseShellExecute = false; info.CreateNoWindow = true; using (var child = Process.Start(info)) { child.WaitForExit(); return child.ExitCode; } } }`
    launcher = join(directory, `newsnext-native-host-${createHash("sha256").update(source).digest("hex").slice(0, 16)}.exe`)
    const sourceFile = join(directory, "launcher.cs")
    await writeFile(sourceFile, source)
    const script = `Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath '${sourceFile.replaceAll("'", "''")}') -OutputAssembly '${launcher.replaceAll("'", "''")}' -OutputType ConsoleApplication`
    try {
      await access(launcher)
    } catch {
      await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script])
    }
  } else {
    launcher = join(directory, "newsnext-native-host")
    await writeFile(launcher, launcherText(process.execPath, args))
    await chmod(launcher, 0o755)
  }
  const written = []
  for (const [index, path] of paths.entries()) {
    const firefox = options.directory ? options.family === "firefox-based" : selected[index] === "firefox"
    await mkdir(resolve(path, ".."), { recursive: true })
    await writeFile(path, `${JSON.stringify(nativeManifest(launcher, firefox, options.production, hostName), null, 2)}\n`)
    if (process.platform === "win32" && !options.directory) await exec("reg.exe", ["ADD", `HKCU\\Software\\${registry[selected[index] as Browser]}\\NativeMessagingHosts\\${hostName}`, "/ve", "/t", "REG_SZ", "/d", path, "/f"])
    written.push(path)
  }
  return { launcher, manifests: written }
}
export async function registration(browser: Browser, production = false, hostName = production ? "app.newsnext.app.host" : "app.newsnext.app.host.dev") {
  const path = manifestPath(browser, hostName)
  try {
    const manifest = JSON.parse(await readFile(path, "utf8"))
    let executableExists = true
    try {
      await access(manifest.path, process.platform === "win32" ? constants.F_OK : constants.X_OK)
    } catch {
      executableExists = false
    }
    const expected = nativeManifest(manifest.path, browser === "firefox", production, hostName)
    const field = browser === "firefox" ? "allowed_extensions" : "allowed_origins"
    const allowed = "allowed_extensions" in expected ? expected.allowed_extensions : expected.allowed_origins
    const authorized = Array.isArray(manifest[field]) && allowed.every(origin => manifest[field].includes(origin)) === true
    return { browser, path, present: true, executable: manifest.path, executableExists, authorized, name: manifest.name, valid: manifest.name === hostName && manifest.type === "stdio" && executableExists && authorized }
  } catch (error) {
    return { browser, path, present: (error as NodeJS.ErrnoException).code !== "ENOENT", valid: false, error: String(error) }
  }
}
