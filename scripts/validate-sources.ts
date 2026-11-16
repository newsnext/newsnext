import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "@newsnext/tooling/daemon/build"
import { defaultConfigRoot } from "@newsnext/tooling/daemon/dev/server-config"

const root = resolve(import.meta.dirname, "../apps/daemon")
const directory = resolve(process.argv[2] ?? process.env.NEWSNEXT_SOURCES_PATH ?? join(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(), "sources"))
const resources = await mkdtemp(join(tmpdir(), "newsnext-source-validation-"))
try {
  await buildDaemon(resources, { librariesOnly: true })
  const child = Bun.spawn(["go", "run", "./cmd/validate-sources", "--resources", resources, directory], { cwd: root, stdout: "inherit", stderr: "inherit" })
  process.exitCode = await child.exited
} finally {
  await rm(resources, { recursive: true, force: true })
}
