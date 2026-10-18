import { access, mkdir, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { launcherText } from "../../cli/src/install.ts"

/** Install a thin entrypoint; the App owns both the CLI and its Bun runtime. */
export async function installDesktopCLI(resources: string, directory = join(homedir(), ".local", "bin")): Promise<string> {
  const runtime = resolve(resources, "../MacOS/bun")
  const entrypoint = join(resources, "app", "daemon", "cli.js")
  await Promise.all([access(runtime), access(entrypoint)])
  await mkdir(directory, { recursive: true })
  const path = join(directory, "newsnext")
  await writeFile(`${path}.tmp`, launcherText(runtime, [entrypoint]), { mode: 0o755 })
  await rename(`${path}.tmp`, path)
  return path
}
