import { copyFile, cp, symlink } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { buildDirectory } from "@newsnext/tooling/directory"

const root = resolve(import.meta.dirname, "../../apps/cli")
export const cliBuildDirectory = join(root, "dist")

if (import.meta.main) {
  const generate = Bun.spawn([process.execPath, join(import.meta.dirname, "generate.ts"), "--check"], { cwd: root, stdout: "inherit", stderr: "inherit" })
  if (await generate.exited !== 0) throw new Error("CLI contract generation failed")
  await buildDirectory(process.argv[2] ?? cliBuildDirectory, async (output) => {
    const name = process.platform === "win32" ? "newsnext.exe" : "newsnext"
    const build = Bun.spawn(["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w", "-o", join(output, name), "./cmd/newsnext"], { cwd: root, env: { ...process.env, CGO_ENABLED: "0" }, stdout: "inherit", stderr: "inherit" })
    if (await build.exited !== 0) throw new Error("Go CLI build failed")

    // Native Messaging cannot select a CLI subcommand; a bundled alias selects the mode.
    const native = join(output, process.platform === "win32" ? "newsnext-native-host.exe" : "newsnext-native-host")
    if (process.platform === "win32") await copyFile(join(output, name), native)
    else await symlink(name, native)

    const skill = join(output, "skills/newsnext-sdk")
    await cp(resolve(root, "../../skills/newsnext-sdk"), skill, { recursive: true })
  })
}
