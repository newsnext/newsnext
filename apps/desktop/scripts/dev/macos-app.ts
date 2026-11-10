import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { createCachedDevelopmentBuild, developmentInputFingerprint } from "./build-cache"

const launchServices = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

async function runCommand(args: string[]): Promise<string> {
  const child = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" })
  const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(`${args[0]} failed: ${error}`)
  return output
}

export function createMacOSDevelopmentApp(output = resolve(import.meta.dirname, "../../.mygo/live")) {
  const root = resolve(import.meta.dirname, "../..")
  const environment = appEnvironment(false)
  const env = { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: "0", NEWSNEXT_DESKTOP_VERIFY: "0", NEWSNEXT_DESKTOP_PACKAGED: "1", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012", NEWSNEXT_DESKTOP_STAGING: output }
  const application = join(output, `darwin-${process.arch === "x64" ? "amd64" : process.arch}`, `${environment.desktopName}.app`)
  const destination = join(homedir(), "Applications", `${environment.desktopName}.app`)
  let context: Promise<string> | undefined
  async function toolchainContext(): Promise<string> {
    const [go, developer] = await Promise.all([
      runCommand(["go", "env", "GOVERSION"]),
      process.env.DEVELOPER_DIR ?? runCommand(["xcode-select", "-p"]),
    ])
    const xcode = await readFile(join(dirname(developer.trim()), "version.plist"), "utf8")
    return JSON.stringify([process.platform, process.arch, process.execPath, Bun.version, go.trim(), developer.trim(), xcode, ...["GOFLAGS", "GOEXPERIMENT", "GOOS", "GOARCH", "CGO_ENABLED", "GOTOOLCHAIN", "NODE_ENV", "SDKROOT", "MYGO_CLI_BINARY", "MACOSX_DEPLOYMENT_TARGET", "NEWSNEXT_MACOS_SIGNING_IDENTITY"].map(key => process.env[key] ?? "")])
  }
  return {
    root,
    developmentUrl: env.NEWSNEXT_DEV_WEB_URL,
    ...createCachedDevelopmentBuild({
      application,
      destination,
      cache: join(output, "build-cache.json"),
      async inputs() {
        context ??= toolchainContext()
        return developmentInputFingerprint(root, await context)
      },
      async build(change) {
        const build = Bun.spawn([process.execPath, "scripts/build/index.ts", "--skip-dmg", ...(change === "runtime" ? ["--runtime-only"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
        if (await build.exited !== 0) throw new Error("Development App build failed")
      },
      async verify(application) {
        await runCommand(["codesign", "--verify", "--deep", "--strict", application])
      },
      install: source => installDevelopmentApp(source, destination, environment.desktopIdentifier),
      log: console.log,
    }),
    launch(executable: string) {
      console.log(`Starting ${destination} with Vite and WidgetKit`)
      return Bun.spawn([executable], { cwd: root, env: { ...env, MYGO_ENV: "development", MYGO_DEV: "1", MYGO_DEV_URL: env.NEWSNEXT_DEV_WEB_URL }, stdout: "inherit", stderr: "inherit" })
    },
  }
}

// Replace complete signed bundles at a stable installation path. Never patch a
// running bundle or retain registration of the private staging directory.
export async function installDevelopmentApp(source: string, destination: string, identifier: string, run = runCommand): Promise<string> {
  const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })
  if (existing && !existing.isDirectory()) throw new Error("The development App destination must be a directory")
  const readIdentifier = (application: string) => run(["plutil", "-extract", "CFBundleIdentifier", "raw", join(application, "Contents/Info.plist")])
  if ((await readIdentifier(source)).trim() !== identifier
    || (existing && (await readIdentifier(destination)).trim() !== identifier)) {
    throw new Error("Refusing to replace an App with a different bundle identifier")
  }
  await mkdir(dirname(destination), { recursive: true })
  const staging = await mkdtemp(join(dirname(destination), ".newsnext-dev-"))
  const next = join(staging, basename(destination))
  const previous = join(staging, "previous.app")
  let retired = false
  let published = false
  let cleanup = true
  try {
    await cp(source, next, { recursive: true, verbatimSymlinks: true })
    await run(["codesign", "--verify", "--deep", "--strict", next])
    if (existing) {
      await rename(destination, previous)
      retired = true
    }
    try {
      await rename(next, destination)
      published = true
      await run([launchServices, "-f", destination])
    } catch (error) {
      try {
        if (published) await rename(destination, next)
        if (retired) {
          await rename(previous, destination)
          await run([launchServices, "-f", destination])
        }
      } catch (restoreError) {
        cleanup = false
        throw new AggregateError([error, restoreError], `Development App recovery failed; retained files in ${staging}`)
      }
      throw error
    }
  } finally {
    if (cleanup) await rm(staging, { recursive: true, force: true })
  }
  return join(destination, "Contents/MacOS", basename(destination, ".app"))
}
