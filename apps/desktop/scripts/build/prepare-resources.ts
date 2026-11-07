import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { developmentUrl, generatedDirectory, production } from "./build-context.ts"
import { publishResources } from "./resource-publisher.ts"

const root = resolve(import.meta.dirname, "../..")
const generatedRoot = join(root, generatedDirectory)
const resources = join(generatedRoot, "resources")
async function run(args: string[]): Promise<void> {
  const child = Bun.spawn([process.execPath, ...args], { cwd: root, env: process.env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop asset preparation failed: ${args.join(" ")}`)
}
const generated = Bun.spawn(["go", "generate", "./src/internal/protocol"], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (await generated.exited !== 0) throw new Error("Desktop control protocol generation failed")
await mkdir(generatedRoot, { recursive: true })
const staging = await mkdtemp(join(generatedRoot, ".prepare-"))
const prepared = join(staging, "resources")
try {
  await mkdir(join(prepared, "app"), { recursive: true })
  await run(["scripts/build/reader-bundle.ts", join(prepared, "app")])
  const runtimeOnly = process.argv.includes("--runtime-only")
  if (!runtimeOnly) {
    if (!developmentUrl) await run(["run", "--cwd", "../web", "build"])
    await run(["scripts/build/app-icons.ts", join(staging, "assets")])
    await run(["scripts/build/native-library.ts", join(staging, "assets/native")])
  }
  await run(["../cli/scripts/build.ts", join(prepared, "bin")])
  const environment = appEnvironment(production)
  const launcher = process.platform === "darwin" ? `../MacOS/${environment.desktopName}` : process.platform === "win32" ? `${environment.desktopName}.exe` : production ? "newsnext" : "newsnext-dev"
  await writeFile(join(prepared, "build.json"), `${JSON.stringify({ framework: "mygo", production, developmentUrl: developmentUrl ?? null, configDirectory: environment.configDirectory, deepLinkScheme: environment.deepLinkScheme, serverRuntime: "go", scriptRuntime: "moejs", launcher }, null, 2)}\n`)
  const daemon = join(prepared, "app/daemon")
  await run(["scripts/build/server-bundle.ts", daemon])
  const server = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
  await copyFile(join(daemon, server), join(prepared, "bin", server))
  await rm(join(daemon, server))

  if (!runtimeOnly) await publishResources(join(staging, "assets"), join(root, ".generated"))
  if (!developmentUrl || process.argv.includes("--clean")) {
    await rm(resources, { recursive: true, force: true })
    await rename(prepared, resources)
  } else {
    await publishResources(prepared, resources)
  }
} finally {
  await rm(staging, { recursive: true, force: true })
}
