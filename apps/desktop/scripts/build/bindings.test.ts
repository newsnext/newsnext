import { Buffer } from "node:buffer"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { expect, it } from "bun:test"
import { checkBindings, checkNativeBindings, checkWebBindings, webBindings } from "./bindings"

it("rejects stale bindings without rewriting the checked-in contract", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-bindings-check-"))
  const generated = join(directory, "generated.ts")
  const expected = join(directory, "tracked.ts")
  try {
    await writeFile(generated, "new API")
    await writeFile(expected, "previous API")
    await expect(checkBindings(generated, expected)).rejects.toThrow("are stale")
    expect(await readFile(expected, "utf8")).toBe("previous API")
    await writeFile(generated, "previous API")
    await expect(checkBindings(generated, expected)).resolves.toBeUndefined()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each(["mygo.gen.ts", "locales.ts"])("checks the generated Web contract including %s", async (file) => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-web-contracts-"))
  const expected = join(directory, "expected")
  try {
    await mkdir(expected)
    for (const name of ["mygo.gen.ts", "locales.ts"]) {
      await cp(join(dirname(webBindings), name), join(expected, name))
      await cp(join(expected, name), join(directory, name))
    }
    await expect(checkWebBindings(directory, expected)).resolves.toBeUndefined()
    const original = await readFile(join(expected, file))
    await writeFile(join(directory, file), "stale generated contract")
    await expect(checkWebBindings(directory, expected)).rejects.toThrow(file)
    expect(await readFile(join(expected, file))).toEqual(original)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it("rejects a stale Go locale accessor through private generation without repairing source files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-native-contracts-"))
  const projectRoot = join(directory, "desktop")
  const desktopRoot = resolve(import.meta.dirname, "../..")
  const tracked = [webBindings, join(dirname(webBindings), "locales.ts"), join(desktopRoot, "internal/app/locales/catalog_gen.go")]
  const original = await Promise.all(tracked.map(path => readFile(path)))
  try {
    for (const source of ["cmd", "internal"]) await cp(join(desktopRoot, source), join(projectRoot, source), { recursive: true })
    for (const file of ["go.mod", "go.sum"]) await cp(join(desktopRoot, file), join(projectRoot, file))
    const webRoot = resolve(projectRoot, "../web/src/lib")
    await mkdir(webRoot, { recursive: true })
    for (const name of ["mygo.gen.ts", "locales.ts"]) await cp(join(dirname(webBindings), name), join(webRoot, name))
    const accessor = join(projectRoot, "internal/app/locales/catalog_gen.go")
    const stale = Buffer.concat([await readFile(accessor), Buffer.from("\n// Stale checked-in accessor.\n")])
    await writeFile(accessor, stale)
    await expect(checkNativeBindings(projectRoot)).rejects.toThrow("catalog_gen.go")
    expect(await readFile(accessor)).toEqual(stale)
    for (const [index, path] of tracked.entries()) expect(await readFile(path)).toEqual(original[index])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 60000)
