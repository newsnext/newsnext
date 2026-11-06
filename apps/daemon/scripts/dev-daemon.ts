import { resolve } from "node:path"
import process from "node:process"
import { endpointPath } from "../src/tooling/ipc.ts"
import { buildDaemon } from "./build.ts"

const root = resolve(import.meta.dirname, "..")
await buildDaemon()
const args = process.argv.slice(2)
const index = args.indexOf("--ipc-name")
if (index !== -1) args.splice(index, 2, "--endpoint", endpointPath(args[index + 1]!))
const child = Bun.spawn([resolve(root, "dist", process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"), ...args, ...(process.env.NEWSNEXT_DEV_WEB_URL ? ["--frontend-origin", process.env.NEWSNEXT_DEV_WEB_URL] : [])], { cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill(signal))
process.exitCode = await child.exited
