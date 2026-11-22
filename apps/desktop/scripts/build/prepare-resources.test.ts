import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import process from "node:process"
import { expect, it } from "bun:test"
import { prepareDesktopResources, resourceParts } from "./prepare-resources"

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "newsnext-resource-preparation-"))
  const inputs = {
    output: join(root, "generated"),
    artifacts: join(root, "artifacts"),
    daemon: join(root, "daemon"),
    cli: join(root, "cli"),
    web: join(root, "web"),
    packaged: false,
    production: false,
  }
  const write = async (path: string, text: string) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  return { root, inputs, write }
}

it("publishes Web changes without reading or touching native resource trees", async () => {
  const { root, inputs, write } = await fixture()
  const native = join(inputs.output, "resources/bin/server")
  try {
    await write(native, "unchanged native binary")
    await utimes(native, 1, 1)
    await write(join(inputs.web, "index.html"), "new page")
    for (const name of ["index.html.gz", "index.html.br", "assets/chunk-old.js"]) await write(join(inputs.output, "web", name), "obsolete")
    await prepareDesktopResources(inputs, "web")
    expect(await readFile(join(inputs.output, "web/index.html"), "utf8")).toBe("new page")
    for (const name of ["index.html.gz", "index.html.br", "assets/chunk-old.js"]) {
      expect(await stat(join(inputs.output, "web", name)).catch(() => null)).toBeNull()
    }
    await expect(prepareDesktopResources({ ...inputs, web: join(root, "missing") }, "web")).rejects.toThrow()
    expect(await readFile(join(inputs.output, "web/index.html"), "utf8")).toBe("new page")
    expect(await readFile(native, "utf8")).toBe("unchanged native binary")
    expect((await stat(native)).mtimeMs).toBe(1000)
    // Other input directories do not exist; Web preparation must not read them.
    expect(await stat(inputs.cli).catch(() => null)).toBeNull()
    expect(await stat(join(inputs.output, "resources/app/daemon/web")).catch(() => null)).toBeNull()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("updates the daemon independently and copies its binary only to bin", async () => {
  const { root, inputs, write } = await fixture()
  const binary = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
  try {
    await write(join(inputs.daemon, binary), "new server")
    await write(join(inputs.daemon, "script.js"), "new script")
    await write(join(inputs.output, "web/index.html"), "existing page")
    await prepareDesktopResources(inputs, "daemon")
    const pointer = JSON.parse(await readFile(join(inputs.output, "daemon/current.json"), "utf8"))
    expect(await readFile(join(pointer.resources, "bin", binary), "utf8")).toBe("new server")
    expect(await readFile(join(pointer.resources, "app/daemon/script.js"), "utf8")).toBe("new script")
    expect(await stat(join(inputs.output, "resources")).catch(() => null)).toBeNull()
    const previous = pointer.resources
    await write(join(inputs.daemon, binary), "replacement server")
    await prepareDesktopResources(inputs, "daemon")
    const next = JSON.parse(await readFile(join(inputs.output, "daemon/current.json"), "utf8"))
    await expect(prepareDesktopResources({ ...inputs, daemon: join(root, "missing") }, "daemon")).rejects.toThrow()
    expect(JSON.parse(await readFile(join(inputs.output, "daemon/current.json"), "utf8")).resources).toBe(next.resources)
    expect(next.resources).not.toBe(previous)
    expect(await readFile(join(previous, "bin", binary), "utf8")).toBe("new server")
    expect(await readFile(join(next.resources, "bin", binary), "utf8")).toBe("replacement server")
    expect(await readFile(join(inputs.output, "web/index.html"), "utf8")).toBe("existing page")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.each([false, true])("assembles a complete runtime with packaged=%s", async (packaged) => {
  const { root, inputs, write } = await fixture()
  inputs.packaged = packaged
  const binary = process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server"
  try {
    for (const [path, text] of [
      [join(inputs.artifacts, "reader/reader.html"), "reader"],
      [join(inputs.artifacts, "assets/icon.png"), "icon"],
      [join(inputs.artifacts, "native/native.a"), "native"],
      [join(inputs.daemon, binary), "server"],
      [join(inputs.daemon, "script.js"), "script"],
      [join(inputs.cli, "newsnext"), "cli"],
      [join(inputs.web, "index.html"), "page"],
    ]) await write(path!, text!)
    if (packaged) {
      const retired = join(inputs.output, "resources/native/retired.dylib")
      await write(retired, "obsolete")
      await prepareDesktopResources(inputs)
      if (process.platform === "darwin") expect(await readFile(join(inputs.output, "resources/native/native.a"), "utf8")).toBe("native")
      expect(await stat(retired).catch(() => null)).toBeNull()
    } else {
      // Turbo can publish independent owners in parallel before starting MyGo.
      await Promise.all(resourceParts.map(part => prepareDesktopResources(inputs, part)))
      const current = await readFile(join(inputs.output, "daemon/current.json"), "utf8")
      await write(join(inputs.output, "resources/bin/retired"), "obsolete")
      // Shell cleanup must not read or republish the independent Web/daemon inputs.
      await prepareDesktopResources({ ...inputs, web: "missing", daemon: "missing" }, "shell")
      expect(await stat(join(inputs.output, "resources/bin/retired")).catch(() => null)).toBeNull()
      expect(await readFile(join(inputs.output, "daemon/current.json"), "utf8")).toBe(current)
    }
    const manifest = JSON.parse(await readFile(join(inputs.output, "resources/build.json"), "utf8"))
    if (packaged) {
      expect(manifest.webDirectory).toBeUndefined()
      expect(await readFile(join(inputs.output, "resources/app/daemon/web/index.html"), "utf8")).toBe("page")
    } else {
      expect(manifest.webDirectory).toBe(join(inputs.output, "web"))
      expect(await readFile(join(manifest.webDirectory, "index.html"), "utf8")).toBe("page")
      expect(await stat(join(inputs.output, "resources/app/daemon/web")).catch(() => null)).toBeNull()
    }
    expect(await readFile(join(inputs.output, "resources/app/reader.html"), "utf8")).toBe("reader")
    const runtime = packaged ? join(inputs.output, "resources") : JSON.parse(await readFile(join(manifest.daemonDirectory, "current.json"), "utf8")).resources
    expect(await readFile(join(runtime, "bin", binary), "utf8")).toBe("server")
    expect(await readFile(join(inputs.output, "icon.png"), "utf8")).toBe("icon")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
