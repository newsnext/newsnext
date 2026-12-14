import assert from "node:assert/strict"
import { constants } from "node:fs"
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { buildDirectory } from "@newsnext/tooling/directory"
import { verificationHost } from "./server-harness.ts"

/** Development and production both load the bundled page without a dev server. */
export async function verifyFrontend(resources: string, directory: string): Promise<void> {
  const staged = join(directory, "resources")
  await mkdir(directory, { recursive: true })
  await cp(resources, staged, { recursive: true, mode: constants.COPYFILE_FICLONE })
  const manifestPath = join(staged, "build.json")
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  try {
    for (const production of [false, true]) {
      await writeFile(manifestPath, JSON.stringify({ ...manifest, production }))
      const host = verificationHost(staged, join(directory, production ? "production" : "development"))
      try {
        const connection = await host.ready()
        for (const path of ["/", "/board/main", "/?add_feed=https%3A%2F%2Fexample.test%2Ffeed"]) {
          const page = await fetch(`${connection.backend}${path}`, { redirect: "error" })
          assert.equal(page.status, 200)
          assert.match(await page.text(), /id="root"/)
        }
      } finally {
        await host.close()
      }
    }
    await rm(join(staged, "app/daemon/web"), { recursive: true })
    const external = join(directory, "web")
    await mkdir(external)
    await writeFile(join(external, "index.html"), "<div id=\"root\">external page</div>")
    await writeFile(manifestPath, JSON.stringify({ ...manifest, production: false, webDirectory: external }))
    const development = verificationHost(staged, join(directory, "external-page"))
    try {
      const connection = await development.ready()
      assert.equal(await (await fetch(connection.backend)).text(), "<div id=\"root\">external page</div>")
      const update = join(directory, "updated-web")
      await mkdir(update)
      await writeFile(join(update, "index.html"), "<div id=\"root\">updated page</div>")
      await buildDirectory(external, destination => cp(update, destination, { recursive: true }))
      assert.equal(await (await fetch(connection.backend)).text(), "<div id=\"root\">updated page</div>")
      assert.equal((await development.connection()).pid, connection.pid, "Web publication must not replace the backend")
    } finally {
      await development.close()
    }
    await writeFile(manifestPath, JSON.stringify({ ...manifest, webDirectory: undefined }))
    const missingPage = verificationHost(staged, join(directory, "missing-page"))
    try {
      const connection = await missingPage.ready()
      const page = await fetch(connection.backend)
      assert.equal(page.status, 404)
      assert.match(await page.text(), /The NewsNext page is missing/)
      const settings = await fetch(`${connection.backend}/api/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Authorization": `Bearer ${connection.token}` },
        body: JSON.stringify({ method: "app.state" }),
      })
      assert.equal(settings.status, 200)
      assert.ok((await settings.json()).result.settings)
    } finally {
      await missingPage.close()
    }
    console.log("Bundled and external pages verified; Web updates retain the backend; missing pages leave native settings available")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
