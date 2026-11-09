import assert from "node:assert/strict"
import { constants } from "node:fs"
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { endpointPath, scopedIpcName } from "@newsnext/daemon/dev/ipc-client"
import { verificationHost } from "./server-harness.ts"

/** Reopening a development App has no development shell environment. */
export async function verifyFrontend(resources: string, directory: string): Promise<void> {
  const staged = join(directory, "resources")
  const config = join(directory, "config")
  await mkdir(directory, { recursive: true })
  await cp(resources, staged, { recursive: true, mode: constants.COPYFILE_FICLONE })
  await rm(join(staged, "app/daemon/web"), { recursive: true })
  const manifestPath = join(staged, "build.json")
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  const endpoint = endpointPath(scopedIpcName(join(config, "data", "newsnext.history.db"), config))
  const frontend = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: request => new URL(request.url).pathname === "/__newsnext_dev"
      ? Response.json({ app: "newsnext-app", endpoint })
      : new Response("Not found", { status: 404 }),
  })
  try {
    await writeFile(manifestPath, JSON.stringify({ ...manifest, production: false, developmentUrl: frontend.url.href }))
    // A manual launch must retain the build's frontend without a development shell.
    const development = verificationHost(staged, config)
    try {
      assert.equal((await development.ready())?.frontend, frontend.url.href, "The build must retain its Vite origin without a parent environment")
    } finally {
      await development.close(true)
    }
    await writeFile(manifestPath, JSON.stringify({ ...manifest, developmentUrl: null }))
    const missingPage = verificationHost(staged, config)
    try {
      await assert.rejects(missingPage.ready(), /The bundled NewsNext page is missing/)
    } finally {
      await missingPage.close(true)
    }
    console.log("Desktop frontend survives a launch without development environment variables; missing bundled pages fail before window loading")
  } finally {
    await frontend.stop(true)
    await rm(directory, { recursive: true, force: true })
  }
}
