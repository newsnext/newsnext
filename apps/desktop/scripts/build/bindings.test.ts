import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, it } from "vitest"
import { checkBindings, checkWebBindings, webBindings } from "./bindings"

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
  try {
    for (const name of ["mygo.gen.ts", "locales.ts"]) await cp(join(dirname(webBindings), name), join(directory, name))
    await expect(checkWebBindings(directory)).resolves.toBeUndefined()
    await writeFile(join(directory, file), "stale generated contract")
    await expect(checkWebBindings(directory)).rejects.toThrow(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
