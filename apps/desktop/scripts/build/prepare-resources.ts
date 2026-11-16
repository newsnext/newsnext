import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { cliBuildDirectory } from "@newsnext/cli/build"
import { daemonBuildDirectory } from "@newsnext/daemon/build"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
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

const resourceTasks = {
  assets: "@newsnext/desktop#build:assets",
  reader: "@newsnext/desktop#build:reader",
  native: "@newsnext/desktop#build:native",
  daemon: "@newsnext/daemon#build",
  cli: "@newsnext/cli#build",
  web: "@newsnext/web#build",
}

export async function prepareDesktopResources(inputs: ResourceInputs, tasks: string[] = [], clean = false): Promise<void> {
  if (tasks.some(task => task !== "@newsnext/desktop#artifacts" && !Object.values(resourceTasks).includes(task))) throw new Error("Unknown desktop resource task")
  if (tasks.length && (clean || inputs.packaged)) throw new Error("Clean and packaged preparation require all resources")
  const all = !tasks.length || tasks.includes("@newsnext/desktop#artifacts")
  const wants = (name: keyof typeof resourceTasks) => all || tasks.includes(resourceTasks[name])
  const webDirectory = join(inputs.output, "web")
  await mkdir(inputs.output, { recursive: true })
  // The live Web directory is outside every resource tree watched by MyGo.
  if (!inputs.packaged && wants("web")) {
    await buildDirectory(webDirectory, directory => cp(inputs.web, directory, { recursive: true }))
  }
  if (!all && tasks.every(task => task === resourceTasks.web)) return

  const resources = join(inputs.output, "resources")
  const staging = await mkdtemp(join(inputs.output, ".prepare-"))
  const assets = join(staging, "assets")
  async function prepareTree(prepared: string): Promise<void> {
    await mkdir(join(prepared, "app"), { recursive: true })
    if (wants("reader")) await cp(join(inputs.artifacts, "reader"), join(prepared, "app"), { recursive: true })
    if (wants("assets")) await cp(join(inputs.artifacts, "assets"), assets, { recursive: true })
    if (all) await mkdir(join(assets, "native"), { recursive: true })
    if (process.platform === "darwin") {
      if (wants("native")) await cp(join(inputs.artifacts, "native"), join(assets, "native"), { recursive: true })
      if (inputs.packaged) await cp(join(inputs.artifacts, "widgets"), join(assets, "native"), { recursive: true })
    }
    if (wants("cli")) await cp(inputs.cli, join(prepared, "bin"), { recursive: true, verbatimSymlinks: true })
    if (all) {
      const environment = appEnvironment(inputs.production)
      const launcher = process.platform === "darwin" ? `../MacOS/${environment.desktopName}` : process.platform === "win32" ? `${environment.desktopName}.exe` : inputs.production ? "newsnext" : "newsnext-dev"
      await writeFile(join(prepared, "build.json"), `${JSON.stringify({ framework: "mygo", production: inputs.production, ...(!inputs.packaged ? { webDirectory } : {}), configDirectory: environment.configDirectory, deepLinkScheme: environment.deepLinkScheme, serverRuntime: "go", scriptRuntime: "moejs", launcher }, null, 2)}\n`)
    }
    if (wants("daemon")) {
      const server = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
      const binary = join(inputs.daemon, server)
      await cp(inputs.daemon, join(prepared, "app/daemon"), { recursive: true, verbatimSymlinks: true, filter: source => source !== binary })
      await mkdir(join(prepared, "bin"), { recursive: true })
      await copyFile(binary, join(prepared, "bin", server))
    }
    if (inputs.packaged && wants("web")) await cp(inputs.web, join(prepared, "app/daemon/web"), { recursive: true })
  }
  try {
    if (inputs.packaged || clean) {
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

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../..")
  const args = process.argv.slice(2)
  await prepareDesktopResources({
    output: join(root, generatedDirectory),
    artifacts: artifactDirectory,
    daemon: daemonBuildDirectory,
    cli: cliBuildDirectory,
    web: resolve(root, "../web/dist"),
    packaged,
    production,
  }, args.filter(arg => arg !== "--clean"), args.includes("--clean"))
}
