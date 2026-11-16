import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { cliBuildDirectory } from "@newsnext/tooling/cli/build"
import { daemonBuildDirectory } from "@newsnext/tooling/daemon/build"
import { buildDirectory } from "@newsnext/tooling/directory"
import { artifactDirectory } from "./artifacts.ts"
import { generatedDirectory, packaged, production } from "./build-context.ts"
import { publishResources } from "./resource-publisher.ts"

interface ResourceInputs {
  output: string
  artifacts: string
  daemon: string
  cli: string
  web: string
  packaged: boolean
  production: boolean
}

export const resourceParts = ["manifest", "assets", "reader", "native", "daemon", "cli", "web"] as const
type ResourcePart = typeof resourceParts[number]

export async function prepareDesktopResources(inputs: ResourceInputs, part?: ResourcePart | "shell"): Promise<void> {
  if (inputs.packaged && part) throw new Error("Packaged preparation requires all resources")
  const wants = (name: ResourcePart) => part === undefined || part === name || (part === "shell" && name !== "web" && name !== "daemon")
  const webDirectory = join(inputs.output, "web")
  const daemonDirectory = join(inputs.output, "daemon")
  const environment = appEnvironment(inputs.production)
  const launcher = process.platform === "darwin" ? `../MacOS/${environment.desktopName}` : process.platform === "win32" ? `${environment.desktopName}.exe` : inputs.production ? "newsnext" : "newsnext-dev"
  const manifest = { framework: "mygo", production: inputs.production, ...(!inputs.packaged ? { webDirectory, daemonDirectory } : {}), configDirectory: environment.configDirectory, deepLinkScheme: environment.deepLinkScheme, launcher }
  async function copyDaemon(destination: string) {
    const server = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
    const binary = join(inputs.daemon, server)
    await cp(inputs.daemon, join(destination, "app/daemon"), { recursive: true, verbatimSymlinks: true, filter: source => source !== binary })
    await mkdir(join(destination, "bin"), { recursive: true })
    await copyFile(binary, join(destination, "bin", server))
  }
  await mkdir(inputs.output, { recursive: true })
  // The live Web directory is outside every resource tree watched by MyGo.
  if (!inputs.packaged && wants("web")) {
    await buildDirectory(webDirectory, directory => cp(inputs.web, directory, { recursive: true }))
  }
  if (!inputs.packaged && wants("daemon")) {
    await mkdir(daemonDirectory, { recursive: true })
    const snapshot = await mkdtemp(join(daemonDirectory, "snapshot-"))
    const pointer = await mkdtemp(join(inputs.output, ".prepare-daemon-"))
    try {
      await copyDaemon(snapshot)
      await writeFile(join(snapshot, "build.json"), `${JSON.stringify(manifest, null, 2)}\n`)
      await writeFile(join(pointer, "current.json"), `${JSON.stringify({ resources: snapshot })}\n`)
      await publishResources(pointer, daemonDirectory)
    } catch (error) {
      await rm(snapshot, { recursive: true, force: true })
      throw error
    } finally {
      await rm(pointer, { recursive: true, force: true })
    }
  }
  if (part === "web" || part === "daemon") return

  const resources = join(inputs.output, "resources")
  const staging = await mkdtemp(join(inputs.output, ".prepare-"))
  const assets = join(staging, "assets")
  async function prepareTree(prepared: string): Promise<void> {
    await mkdir(join(prepared, "app"), { recursive: true })
    if (wants("reader")) await cp(join(inputs.artifacts, "reader"), join(prepared, "app"), { recursive: true })
    if (wants("assets")) await cp(join(inputs.artifacts, "assets"), assets, { recursive: true })
    if (part === undefined || part === "shell") await mkdir(join(assets, "native"), { recursive: true })
    if (process.platform === "darwin") {
      if (wants("native")) await cp(join(inputs.artifacts, "native"), join(assets, "native"), { recursive: true })
      if (inputs.packaged) await cp(join(inputs.artifacts, "widgets"), join(assets, "native"), { recursive: true })
    }
    if (wants("cli")) await cp(inputs.cli, join(prepared, "bin"), { recursive: true, verbatimSymlinks: true })
    if (wants("manifest")) {
      await writeFile(join(prepared, "build.json"), `${JSON.stringify(manifest, null, 2)}\n`)
    }
    if (inputs.packaged && wants("daemon")) await copyDaemon(prepared)
    if (inputs.packaged && wants("web")) await cp(inputs.web, join(prepared, "app/daemon/web"), { recursive: true })
  }
  try {
    if (part === undefined || part === "shell") {
      await buildDirectory(resources, prepareTree)
    } else {
      const prepared = join(staging, "resources")
      await prepareTree(prepared)
      await publishResources(prepared, resources)
    }
    if (wants("assets") || (process.platform === "darwin" && wants("native"))) await publishResources(assets, inputs.output)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export function desktopResourceInputs(): ResourceInputs {
  const root = resolve(import.meta.dirname, "../..")
  return {
    output: join(root, generatedDirectory),
    artifacts: artifactDirectory,
    daemon: daemonBuildDirectory,
    cli: cliBuildDirectory,
    web: resolve(root, "../web/dist"),
    packaged,
    production,
  }
}

if (import.meta.main) {
  if (process.argv.length !== 2) throw new Error("Unknown resource preparation argument")
  await prepareDesktopResources(desktopResourceInputs())
}
