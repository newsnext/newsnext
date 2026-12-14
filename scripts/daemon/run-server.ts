import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "./build.ts"

const root = resolve(import.meta.dirname, "../../apps/daemon")
const output = await mkdtemp(join(tmpdir(), "newsnext-daemon-dev-"))
try {
  const libraries = join(output, "app/daemon")
  await buildDaemon(libraries)
  await mkdir(join(output, "bin"))
  const executable = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
  await rename(join(libraries, executable), join(output, "bin", executable))
  await cp(resolve(process.env.NEWSNEXT_WEB_DIST ?? resolve(root, "../web/dist")), join(libraries, "web"), { recursive: true })
  await writeFile(join(output, "build.json"), JSON.stringify({ production: false }))
  const args = process.argv.slice(2)
  const child = Bun.spawn([join(output, "bin", executable), "--resources", libraries, "--web-directory", join(libraries, "web"), "--runtime-directory", output, ...args], {
    cwd: root,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  })
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill(signal))
  process.exitCode = await child.exited
} finally {
  await rm(output, { recursive: true, force: true })
}
