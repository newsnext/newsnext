import assert from "node:assert/strict"
import { chmod, mkdir, rename, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"

const bunVersion = "1.4.4-canary.20261029.1"
export const bunRevision = "da867c60bf0bcbf9d6d36994f8ca0efa42075115"
const root = join(import.meta.dirname, "..")
const platform = process.platform === "win32" ? "windows" : process.platform
const arch = process.arch === "arm64" ? "aarch64" : process.arch
const name = process.platform === "win32" ? "bun.exe" : "bun"
export const compiler = Bun.resolveSync(`@oven/bun-${platform}-${arch}/bin/${name}`, root)

export async function buildBunRuntime(directory: string): Promise<void> {
  const version = Bun.spawnSync([compiler, "--revision"], { env: { ...process.env, BUN_BE_BUN: "1" } })
  assert.equal(version.exitCode, 0, version.stderr.toString())
  assert.ok(version.stdout.toString().includes(bunRevision.slice(0, 9)), "Unexpected pinned Bun compiler revision")
  await mkdir(directory, { recursive: true })
  const output = join(directory, name)
  const temporary = join(directory, process.platform === "win32" ? "bun.tmp.exe" : "bun.tmp")
  const child = Bun.spawn([compiler, "build", "--compile", "--trim", "--minify", "--compile-autoload-package-json", "--compile-autoload-tsconfig", join(root, "src/bun/script-runner.ts"), "--outfile", temporary], { stdout: "inherit", stderr: "inherit" })
  assert.equal(await child.exited, 0, "Bun runtime compilation failed")
  const probe = Bun.spawnSync([temporary, "build", "--help"], { env: { ...process.env, BUN_BE_BUN: "1" } })
  assert.equal(probe.exitCode, 70, "The shipped runtime must exclude Bun's command line")
  assert.match(probe.stderr.toString(), /doesn't include the Bun command line/)
  await chmod(temporary, 0o755)
  await rename(temporary, output)
  const metadata = { packageVersion: bunVersion, revision: bunRevision, cli: false, bytes: (await stat(output)).size, compilerBytes: (await stat(compiler)).size }
  await writeFile(join(directory, "runtime.json"), `${JSON.stringify(metadata, null, 2)}\n`)
  console.log(`Trimmed Bun runtime: ${(metadata.bytes / 1024 / 1024).toFixed(2)} MiB (compiler ${(metadata.compilerBytes / 1024 / 1024).toFixed(2)} MiB)`)
}
