import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import process from "node:process"
import { binaryPath } from "mygo-cli"
import config from "../../mygo.config.ts"

const root = resolve(import.meta.dirname, "../..")
export const webBindings = resolve(root, "../web/src/lib/mygo.gen.ts")

export async function checkBindings(generated: string, expectedPath = webBindings): Promise<void> {
  const [actual, expected] = await Promise.all([readFile(generated), readFile(expectedPath)])
  if (!actual.equals(expected)) throw new Error(`Native bindings or catalogs are stale (${basename(expectedPath)}); run bun run desktop:prepare before building the frontend`)
}

export async function checkWebBindings(directory: string): Promise<void> {
  await checkBindings(join(directory, "mygo.gen.ts"))
  await checkBindings(join(directory, "locales.ts"), join(dirname(webBindings), "locales.ts"))
}

if (import.meta.main) {
  const work = await mkdtemp(join(tmpdir(), "newsnext-bindings-"))
  try {
    // MyGo also generates Go/TS locale accessors before compiling bindings.
    // Run its complete generator against a private source snapshot so checks
    // cannot repair tracked files or race the frontend's build inputs.
    await cp(join(root, "src"), join(work, "src"), { recursive: true })
    for (const file of ["go.mod", "go.sum"]) await cp(join(root, file), join(work, file))
    await writeFile(join(work, "mygo.json"), JSON.stringify({ ...config, bindings: "mygo.gen.ts" }))
    const module = Bun.spawn(["go", "mod", "edit", "-replace", `newsnext/server=${resolve(root, "../daemon")}`], { cwd: work, env: process.env, stdout: "inherit", stderr: "inherit" })
    if (await module.exited !== 0) throw new Error("Native binding check preparation failed")
    const generate = Bun.spawn([binaryPath(), "generate", work], { cwd: root, env: process.env, stdout: "inherit", stderr: "inherit" })
    if (await generate.exited !== 0) throw new Error("Native binding check failed")
    await checkWebBindings(work)
    await checkBindings(join(work, "src/locales/catalog_gen.go"), join(root, "src/locales/catalog_gen.go"))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
