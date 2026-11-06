import process from "node:process"
import { expect, it } from "vitest"
import { stream } from "./transport"

const command = (source: string): [string, ...string[]] => [process.execPath, "-e", source]
const frame = (value: object) => `${JSON.stringify({ version: 1, ...value })}\n`

it("decodes split UTF-8 frames and sends the request through CLI stdin", async () => {
  const source = `
    const input = await Bun.stdin.json();
    const bytes = new TextEncoder().encode(JSON.stringify({version:1,type:'data',data:{input,text:'新闻😀'}})+'\\n'+JSON.stringify({version:1,type:'end'})+'\\n');
    for (const byte of bytes) { await Bun.write(Bun.stdout, new Uint8Array([byte])); await Bun.sleep(1); }
  `
  const values = await Array.fromAsync(stream({ command: command(source) }, { method: "status" }, { timeoutMs: 1234 }))
  expect(values).toEqual([{ input: { method: "status", version: 1, timeoutMs: 1234 }, text: "新闻😀" }])
})

it.each([
  "not json\n",
  frame({ type: "data", data: 42 }),
  frame({ type: "end" }) + frame({ type: "data", data: 42 }),
  frame({ type: "end" }).trim(),
])("rejects malformed or incomplete CLI output: %j", async (output) => {
  await expect(Array.fromAsync(stream({ command: command(`await Bun.write(Bun.stdout, ${JSON.stringify(output)})`) }, {}))).rejects.toMatchObject({ code: "SDK_PROTOCOL_ERROR" })
})

it("preserves structured CLI errors", async () => {
  const output = frame({ type: "error", error: { code: "FEED_LOGIN_REQUIRED", message: "Sign in", loginUrl: "https://example.com/login" } })
  await expect(Array.fromAsync(stream({ command: command(`await Bun.write(Bun.stdout, ${JSON.stringify(output)})`) }, {}))).rejects.toMatchObject({ code: "FEED_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
})

it("drains stderr concurrently and bounds failure diagnostics", async () => {
  const source = `await Bun.write(Bun.stderr, 'x'.repeat(256 * 1024) + 'last diagnostic'); process.exit(7)`
  const error = await Array.fromAsync(stream({ command: command(source) }, {})).catch(error => error)
  expect(error).toMatchObject({ code: "CLI_EXIT" })
  expect(error.message).toContain("code 7")
  expect(error.message).toMatch(/last diagnostic$/)
  expect(error.message.length).toBeLessThan(8300)
})

it.each(["abort", "return"])("terminates and reaps a CLI on consumer %s", async (mode) => {
  const controller = new AbortController()
  const source = `console.log(JSON.stringify({version:1,type:'data',data:process.pid})); setInterval(()=>{},1000)`
  const frames = stream<number>({ command: command(source), signal: controller.signal }, {})
  const { value: pid } = await frames.next()
  try {
    expect(pid).toBeTypeOf("number")
    if (mode === "abort") {
      const pending = frames.next()
      controller.abort()
      await expect(pending).rejects.toMatchObject({ code: "ABORTED" })
    } else {
      await frames.return(undefined)
    }
    expect(() => process.kill(pid!, 0)).toThrow()
  } finally {
    controller.abort()
    await frames.return(undefined)
  }
})

it.skipIf(process.platform === "win32")("times out an idle CLI and reaps descendants that inherited its pipes", async () => {
  const source = `Bun.spawn([process.execPath,'-e','setInterval(()=>{},1000)'], {stdout:'inherit',stderr:'inherit'}); process.exit(0)`
  await expect(Array.fromAsync(stream({ command: command(source), timeoutMs: 1 }, {}))).rejects.toMatchObject({ code: "TIMEOUT" })
})

it("keeps the idle timeout active after yielding a frame", async () => {
  const source = `console.log(JSON.stringify({version:1,type:'data',data:42}));setInterval(()=>{},1000)`
  const frames = stream({ command: command(source), timeoutMs: 1 }, {})
  expect((await frames.next()).value).toBe(42)
  await expect(frames.next()).rejects.toMatchObject({ code: "TIMEOUT" })
})
