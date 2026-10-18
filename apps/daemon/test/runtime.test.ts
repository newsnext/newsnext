import { execFile } from "node:child_process"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { promisify } from "node:util"
import { expect, it } from "vitest"
import { Runtime } from "../src/runtime.ts"
import { write } from "./helpers.ts"

it("bun Source Workers resolve static helper imports in nested author modules", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "newsnext-source-imports-")))
  const entry = join(root, "index.js")
  const helper = join(root, "helper.js")
  try {
    await write(helper, `import { md5 } from '@newsnext/sdk/source'; export { md5 }; export const title = await md5('newsnext');`)
    await write(entry, `
      import { md5 } from '@newsnext/sdk/source';
      import { title, md5 as helperMd5 } from './helper.js';
      if (md5 !== helperMd5) throw new Error('Source helper instances must match');
      export default { title, color: 'slate', sources: {
        feed: { loader: { type: 'custom', load: async () => ({ items: [] }) } }
      } };
    `)
    const script = `
      import { Runtime } from ${JSON.stringify(new URL("../src/runtime.ts", import.meta.url).href)};
      const runtime = new Runtime(async () => null);
      try { console.log(JSON.stringify(await runtime.execute({ kind: 'catalog', entry: ${JSON.stringify(entry)} }))); }
      finally { await runtime.close(); }
    `
    const runner = join(root, "runner.mjs")
    await write(runner, script)
    const { stdout } = await promisify(execFile)(process.execPath, [runner], { timeout: 10000 })
    const result = JSON.parse(stdout)
    expect(result.provider.title).toMatch(/^[a-f0-9]{32}$/)
    expect(result.provider.sources.feed.loader.load.kind).toBe("load")
    expect(result.dependencies).toEqual(expect.arrayContaining([entry, helper]))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("uncloneable task inputs release Worker capacity immediately", async () => {
  const runtime = new Runtime(async () => null)
  try {
    for (let index = 0; index < 5; index++) {
      await expect(runtime.execute({ kind: "eval", script: "", value: () => {} }, 5000)).rejects.toMatchObject({ name: "DataCloneError" })
    }
    const result = await runtime.execute({ kind: "eval", script: "return 42" }, 5000)
    expect(result).toStrictEqual({ stdout: "42\n", stderr: "" })
  } finally {
    await runtime.close()
  }
})

it("uncloneable host results return an error and subsequent calls still work", async () => {
  let calls = 0
  const runtime = new Runtime(async () => ++calls === 1 ? () => {} : { pid: 42 })
  try {
    const result = await runtime.execute({ kind: "eval", script: `
      try { await client.status(); throw new Error('Expected clone failure'); }
      catch (error) { if (error.name !== 'DataCloneError') throw error; }
      return (await client.status()).pid;
    ` }, 5000)
    expect(result).toStrictEqual({ stdout: "42\n", stderr: "" })
    expect(calls).toBe(2)
  } finally {
    await runtime.close()
  }
})

it("uncloneable Worker calls reject locally and subsequent calls still work", async () => {
  let calls = 0
  const runtime = new Runtime(async () => {
    calls++
    return { pid: 42 }
  })
  try {
    const result = await runtime.execute({ kind: "eval", script: `
      try { await client.plugins.execute('sample', { value: () => {} }); throw new Error('Expected clone failure'); }
      catch (error) { if (error.name !== 'DataCloneError') throw error; }
      return (await client.status()).pid;
    ` }, 5000)
    expect(result).toStrictEqual({ stdout: "42\n", stderr: "" })
    expect(calls).toBe(1)
  } finally {
    await runtime.close()
  }
})
