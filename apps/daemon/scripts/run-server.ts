import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "./build.ts"

const root = resolve(import.meta.dirname, "..")
const output = await mkdtemp(join(tmpdir(), "newsnext-daemon-dev-"))
try {
  await buildDaemon(output)
  await cp(resolve(root, "../web/dist"), join(output, "web"), { recursive: true })
  const args = process.argv.slice(2)
  const child = Bun.spawn([resolve(output, process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"), ...args], {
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
