import { readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/tooling/daemon/dev/ipc-client"
import { defaultConfigRoot } from "@newsnext/tooling/daemon/dev/server-config"
import { desktopResourceInputs, prepareDesktopResources, resourceParts } from "../build/prepare-resources"

// CLI-only changes must not restart the server. Commit the applied pointer only
// after the restart succeeds, so a later watch pass can retry failures.
export async function applyDaemonBuild(directory: string, apply: () => Promise<void>): Promise<void> {
  const current = await readFile(join(directory, "current.json"), "utf8")
  const applied = join(directory, "applied.json")
  const previous = await readFile(applied, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
  if (current === previous) return
  await apply()
  await writeFile(applied, current)
}

async function restartServer(output: string): Promise<void> {
  const configRoot = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot())
  const database = resolve(process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(configRoot, "data", "newsnext.history.db"))
  const endpoint = process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, configRoot))
  // Publishing must never start an intentionally stopped server.
  if (await rpcCall(endpoint, "status", {}, 1000).then(() => true, () => false)) {
    const cli = join(output, "resources/bin", process.platform === "win32" ? "newsnext.exe" : "newsnext")
    const restart = Bun.spawn([cli, "--config-dir", configRoot, "--db", database, "--ipc-name", endpoint.replace(/^.*[\\/]/, ""), "restart"], {
      stdout: "pipe",
      stderr: "inherit",
    })
    const [code, stdout] = await Promise.all([restart.exited, new Response(restart.stdout).text()])
    if (code !== 0) {
      process.stderr.write(stdout)
      throw new Error(`Development server restart failed (${code})`)
    }
    console.log("Development server restarted.")
  }
}

if (import.meta.main) {
  const part = resourceParts.find(part => part === process.argv[2])
  const server = process.argv[2] === "server"
  if ((!part && !server) || process.argv.length !== 3) throw new Error("Select one development resource part")
  const inputs = desktopResourceInputs()
  if (part) await prepareDesktopResources(inputs, part)
  if (server) await applyDaemonBuild(join(inputs.output, "daemon"), () => restartServer(inputs.output))
}
