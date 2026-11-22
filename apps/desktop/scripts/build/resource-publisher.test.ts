import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, it } from "bun:test"
import { publishResources } from "./resource-publisher"

it("keeps unchanged timestamps and retired paths available to the MyGo reader", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-resources-"))
  try {
    const source = join(root, "prepared")
    const published = join(root, "published")
    await mkdir(source)
    await writeFile(join(source, "entry.js"), "import './chunk-old.js'")
    await writeFile(join(source, "chunk-old.js"), "old")
    await publishResources(source, published)
    await utimes(join(published, "entry.js"), 1, 1)
    const previous = await stat(join(published, "entry.js"))
    await publishResources(source, published)
    expect((await stat(join(published, "entry.js"))).mtimeMs).toBe(previous.mtimeMs)

    await rm(join(source, "chunk-old.js"))
    await writeFile(join(source, "chunk-new.js"), "new")
    await writeFile(join(source, "entry.js"), "import './chunk-new.js'")
    await publishResources(source, published)
    expect(await readFile(join(published, "entry.js"), "utf8")).toContain("chunk-new.js")
    expect(await readFile(join(published, "chunk-new.js"), "utf8")).toBe("new")
    expect(await readFile(join(published, "chunk-old.js"), "utf8")).toBe("old")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("keeps skill files present and complete while publishing replacements", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-resources-"))
  const source = join(root, "prepared")
  const published = join(root, "published")
  const relative = "bin/skills/newsnext-sdk/references/schemas/params.json"
  const input = join(source, relative)
  const output = join(published, relative)
  const versions = ["a".repeat(1 << 18), "b".repeat(1 << 18)]
  const publishing = new AbortController()
  let reads = 0
  let failure: unknown
  try {
    await mkdir(dirname(input), { recursive: true })
    await writeFile(input, versions[0]!)
    await publishResources(source, published)
    const reading = (async () => {
      while (!publishing.signal.aborted) {
        expect(versions).toContain(await readFile(output, "utf8"))
        reads++
      }
    })().catch(error => failure = error)
    try {
      for (let index = 0; index < 6; index++) {
        await writeFile(input, versions[index % versions.length]!)
        await publishResources(source, published)
      }
    } finally {
      publishing.abort()
      await reading
    }
    if (failure) throw failure
    expect(reads).toBeGreaterThan(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
