import { join, resolve } from "node:path"
import process from "node:process"
import { defaultConfigRoot } from "@newsnext/tooling/daemon/dev/server-config"

const root = resolve(import.meta.dirname, "../apps/daemon")
const target = resolve(process.argv[2] ?? process.env.NEWSNEXT_SOURCES_PATH ?? join(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(), "sources"))
const child = Bun.spawn(["go", "run", "./cmd/validate-sources", target], { cwd: root, stdout: "inherit", stderr: "inherit" })
process.exitCode = await child.exited
