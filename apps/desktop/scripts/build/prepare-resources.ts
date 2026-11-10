import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/build-tools/directory"
import { cliBuildDirectory } from "@newsnext/cli/build"
import { daemonBuildDirectory } from "@newsnext/daemon/build"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { artifactDirectory } from "./artifacts.ts"
import { developmentUrl, generatedDirectory, packaged, production } from "./build-context.ts"
import { publishResources } from "./resource-publisher.ts"

const root = resolve(import.meta.dirname, "../..")
const generatedRoot = join(root, generatedDirectory)
const resources = join(generatedRoot, "resources")
if (process.argv.slice(2).some(value => value !== "--clean")) throw new Error("Unknown desktop resource preparation argument")
await mkdir(generatedRoot, { recursive: true })
const staging = await mkdtemp(join(generatedRoot, ".prepare-"))
const prepared = join(staging, "resources")
async function prepareResources(prepared: string): Promise<void> {
  await mkdir(join(prepared, "app"), { recursive: true })
  await cp(join(artifactDirectory, "reader"), join(prepared, "app"), { recursive: true })
  await cp(join(artifactDirectory, "assets"), join(staging, "assets"), { recursive: true })
  await mkdir(join(staging, "assets/native"), { recursive: true })
  if (process.platform === "darwin") {
    await cp(join(artifactDirectory, "native"), join(staging, "assets/native"), { recursive: true })
    if (packaged) await cp(join(artifactDirectory, "widgets"), join(staging, "assets/native"), { recursive: true })
  }
  await cp(cliBuildDirectory, join(prepared, "bin"), { recursive: true, verbatimSymlinks: true })
  const environment = appEnvironment(production)
  const launcher = process.platform === "darwin" ? `../MacOS/${environment.desktopName}` : process.platform === "win32" ? `${environment.desktopName}.exe` : production ? "newsnext" : "newsnext-dev"
  await writeFile(join(prepared, "build.json"), `${JSON.stringify({ framework: "mygo", production, developmentUrl: developmentUrl ?? null, configDirectory: environment.configDirectory, deepLinkScheme: environment.deepLinkScheme, serverRuntime: "go", scriptRuntime: "moejs", launcher }, null, 2)}\n`)
  const daemon = join(prepared, "app/daemon")
  await cp(daemonBuildDirectory, daemon, { recursive: true, verbatimSymlinks: true })
  await cp(join(root, developmentUrl ? "../web/public/insights" : "../web/dist"), join(daemon, developmentUrl ? "web/insights" : "web"), { recursive: true })
  const server = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
  await copyFile(join(daemon, server), join(prepared, "bin", server))
  await rm(join(daemon, server))

  await publishResources(join(staging, "assets"), generatedRoot)
}

try {
  if (!developmentUrl || process.argv.includes("--clean")) {
    await buildDirectory(resources, prepareResources)
  } else {
    await prepareResources(prepared)
    await publishResources(prepared, resources)
  }
} finally {
  await rm(staging, { recursive: true, force: true })
}
