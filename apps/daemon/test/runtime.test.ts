import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"
import { Runtime } from "../src/runtime.ts"
import { write } from "./helpers.ts"

it("bun Feed Workers resolve static helper imports in nested author modules", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "newsnext-source-imports-")))
  const entry = join(root, "index.js")
  const helper = join(root, "helper.js")
  const metadata = join(root, "metadata.json")
  try {
    await write(metadata, { color: "slate" })
    await write(helper, `import { md5 } from '@newsnext/sdk/source'; export { md5 }; export const title = await md5('newsnext');`)
    await write(entry, `
      import { md5 } from '@newsnext/sdk/source';
      import { title, md5 as helperMd5 } from './helper.js';
      import metadata from './metadata.json' with { type: 'json' };
      if (md5 !== helperMd5) throw new Error('Feed helper instances must match');
      export default { ...metadata, title, feeds: {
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
    const child = Bun.spawn([process.execPath, runner], { stdout: "pipe", stderr: "pipe", timeout: 10000 })
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    expect(code, stderr).toBe(0)
    const result = JSON.parse(stdout)
    expect(result.source.title).toBe("ae498d2f44b5134c8fef8ee9b66517c8")
    expect(result.source.feeds.feed.loader.load.kind).toBe("load")
    expect(result.dependencies).toEqual(expect.arrayContaining([entry, helper, metadata]))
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

it("insight producers resolve analytics helpers from the host outside the workspace", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "newsnext-insight-analytics-")))
  const runtime = new Runtime(async () => null)
  try {
    const entry = join(root, "data.mjs")
    await write(join(root, "helper.mjs"), `import { groupCount } from '@newsnext/sdk/analytics'; export const counts = groupCount(['a', 'a', 'b'], value => value);`)
    await write(entry, `import { counts } from './helper.mjs'; export default async () => counts;`)
    const result = await runtime.execute({ kind: "insight", entry, context: {} }, 5000) as { output: unknown, dependencies: Record<string, string> }
    expect(result.output).toEqual([{ label: "a", value: 2 }, { label: "b", value: 1 }])
    expect(Object.keys(result.dependencies)).toEqual(expect.arrayContaining([entry, join(root, "helper.mjs")]))
  } finally {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})

it("preserves login metadata from task failures", async () => {
  const runtime = new Runtime(async () => null)
  try {
    await expect(runtime.execute({ kind: "eval", script: `throw Object.assign(new Error('Sign in'), { code: 'FEED_LOGIN_REQUIRED', loginUrl: 'https://example.com/login' });` }, 5000))
      .rejects
      .toMatchObject({ code: "FEED_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
  } finally {
    await runtime.close()
  }
})

it("reuses Insight modules with JSON imports and reloads only when the raw JSON changes", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "newsnext-insight-json-")))
  const runtime = new Runtime(async () => null)
  try {
    const entry = join(root, "data.mjs")
    const data = join(root, "values.json")
    await write(data, "{\"title\":\"Original\",\"values\":[0,false,null],\"__proto__\":{\"kept\":true}}")
    await write(entry, `import values from './values.json' with { type: 'json' }; let runs = 0; export default async () => ({ title: values.title, values: values.values, ownProto: Object.hasOwn(values, '__proto__'), runs: ++runs });`)
    const input = { kind: "insight", entry, context: {} }
    const first = await runtime.execute(input, 5000) as { output: unknown }
    expect(first.output).toEqual({ title: "Original", values: [0, false, null], ownProto: true, runs: 1 })
    expect((await runtime.execute(input, 5000) as { output: unknown }).output).toEqual({ title: "Original", values: [0, false, null], ownProto: true, runs: 2 })
    await write(data, { title: "Changed", values: [] })
    expect((await runtime.execute(input, 5000) as { output: unknown }).output).toEqual({ title: "Changed", values: [], ownProto: false, runs: 1 })
  } finally {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})
