import { join, resolve } from "node:path"
import process from "node:process"
import { buildDaemon } from "@newsnext/daemon/build"
import { defaultConfigRoot } from "@newsnext/daemon/dev/server-config"

const root = resolve(import.meta.dirname, "../apps/daemon")
const directory = resolve(process.argv[2] ?? process.env.NEWSNEXT_SOURCES_PATH ?? join(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(), "sources"))
await buildDaemon(undefined, { librariesOnly: true })
const child = Bun.spawn(["go", "run", "./cmd/validate-sources", "--resources", join(root, "dist"), directory], { cwd: root, stdout: "inherit", stderr: "inherit" })
process.exitCode = await child.exited
