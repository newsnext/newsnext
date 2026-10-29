import { existsSync } from "node:fs"
import { resolve } from "node:path"
import process from "node:process"

// Electrobun executes hooks from the project root, including watch rebuilds.
const root = process.cwd()
if (!existsSync(resolve(root, "electrobun.config.ts"))) throw new Error("Run the desktop build hook from apps/desktop")

async function run(args: string[]): Promise<void> {
  const child = Bun.spawn([process.execPath, ...args], { cwd: root, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop asset preparation failed: ${args.join(" ")}`)
}

// Root build commands prepare Web assets once. Direct Electrobun builds also
// work from a clean checkout, without rebuilding the Web UI on native edits.
if (!existsSync(resolve(root, "../web/dist/index.html"))) {
  await run(["run", "--cwd", "../web", process.env.ELECTROBUN_BUILD_ENV === "dev" ? "build:dev" : "build"])
}

for (const script of ["icons", "native", "bridge", "runtime"]) {
  await run([`scripts/${script}.ts`])
}
