import { copyFile, cp, mkdir, rename, rm, symlink } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dirname, "..")
const generate = Bun.spawn([process.execPath, "scripts/generate.ts"], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (await generate.exited !== 0) throw new Error("CLI contract generation failed")
const output = resolve(process.argv[2] ?? join(root, "dist"))
await mkdir(output, { recursive: true })
const name = process.platform === "win32" ? "newsnext.exe" : "newsnext"
const build = Bun.spawn(["go", "build", "-trimpath", "-ldflags=-s -w", "-o", join(output, name), "./src"], { cwd: root, env: { ...process.env, CGO_ENABLED: "0" }, stdout: "inherit", stderr: "inherit" })
if (await build.exited !== 0) throw new Error("Go CLI build failed")

// Native Messaging cannot select a CLI subcommand; a bundled alias selects the mode.
const native = join(output, process.platform === "win32" ? "newsnext-native-host.exe" : "newsnext-native-host")
const temporary = `${native}.tmp`
await rm(temporary, { force: true })
if (process.platform === "win32") await copyFile(join(output, name), temporary)
else await symlink(name, temporary)
await rename(temporary, native)

const skill = join(output, "skills/newsnext-sdk")
await rm(skill, { recursive: true, force: true })
await cp(resolve(root, "../../skills/newsnext-sdk"), skill, { recursive: true })
