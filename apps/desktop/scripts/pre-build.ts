import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { delimiter, dirname, join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { developmentUrl, generatedDirectory, production } from "./build-environment.ts"
import { buildBunRuntime, bunRevision, compiler } from "./bun-runtime.ts"

const root = resolve(import.meta.dirname, "..")
const generatedRoot = join(root, generatedDirectory)
const resources = join(generatedRoot, "resources")
async function run(args: string[]): Promise<void> {
  const child = Bun.spawn([compiler, ...args], { cwd: root, env: { ...process.env, PATH: `${dirname(compiler)}${delimiter}${process.env.PATH ?? ""}` }, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop asset preparation failed: ${args.join(" ")}`)
}
const generated = Bun.spawn(["go", "generate", "./src/internal/protocol"], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (await generated.exited !== 0) throw new Error("Desktop control protocol generation failed")
await mkdir(join(resources, "app"), { recursive: true })
await run(["scripts/reader.ts"])
if (!process.argv.includes("--runtime-only")) {
  if (!developmentUrl) await run(["run", "--cwd", "../web", "build"])
  await run(["scripts/icons.ts"])
  await run(["scripts/native.ts"])
  await buildBunRuntime(join(resources, "bin"))
}
await run(["../cli/scripts/build.ts", join(resources, "bin")])
const environment = appEnvironment(production)
const launcher = process.platform === "darwin" ? `../MacOS/${environment.desktopName}` : process.platform === "win32" ? `${environment.desktopName}.exe` : production ? "newsnext" : "newsnext-dev"
await writeFile(join(resources, "build.json"), `${JSON.stringify({ framework: "mygo", production, developmentUrl: developmentUrl ?? null, configDirectory: environment.configDirectory, deepLinkScheme: environment.deepLinkScheme, bunRevision, launcher }, null, 2)}\n`)
await run(["scripts/runtime.ts"])
const destination = join(resources, "app/daemon")
const backup = join(generatedRoot, "previous-runtime")
await rm(backup, { recursive: true, force: true })
try {
  await rename(destination, backup)
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
}
await rename(join(generatedRoot, "runtime"), destination)
await rm(backup, { recursive: true, force: true })
