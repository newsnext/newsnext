import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"

export async function verifyRuntime(runtime: string, root: string): Promise<void> {
  for (const command of ["build", "check", "install", "test", "fmt", "run"]) {
    const child = Bun.spawnSync([runtime, command, "--help"], { env: { ...process.env, BUN_BE_BUN: "1" } })
    assert.equal(child.exitCode, 70, `${command} must be absent from the runtime`)
    assert.match(child.stderr.toString(), /doesn't include the Bun command line/)
  }
  await writeFile(join(root, "dependency.ts"), "export const value: number = 40\n")
  await writeFile(join(root, "worker.ts"), "self.onmessage = event => self.postMessage(event.data + 1)\n")
  await writeFile(join(root, "runtime.ts"), `
import assert from "node:assert/strict"
import { realpathSync } from "node:fs"
import { Database } from "bun:sqlite"
import { dlopen, FFIType, JSCallback } from "bun:ffi"
import { value } from "./dependency.ts"
assert.equal(realpathSync(process.argv[1]), import.meta.path)
assert.equal(process.argv[2], "argument with spaces")
const expression = String(value + 2)
assert.equal(eval(expression), 42)
assert.equal(new Function("return " + expression)(), 42)
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
await new Promise((resolve, reject) => { worker.onmessage = e => { assert.equal(e.data, 42); resolve() }; worker.onerror = reject; worker.postMessage(41) })
worker.terminate()
const db = new Database(":memory:")
assert.equal(db.query("select 42 as value").get().value, 42)
db.close()
assert.ok(Bun.XML.parse("<root><value>42</value></root>"))
assert.equal(await new HTMLRewriter().on("p", { element(e) { e.setInnerContent("42") } }).transform(new Response("<p>old</p>")).text(), "<p>42</p>")
const symbol = process.platform === "win32" ? "GetCurrentProcessId" : "getpid"
const library = process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : process.platform === "win32" ? "kernel32.dll" : "libc.so.6"
const native = dlopen(library, { [symbol]: { args: [], returns: FFIType.u32 } })
assert.equal(native.symbols[symbol](), process.pid)
const callback = new JSCallback(() => 42, { args: [], returns: FFIType.i32 })
callback.close()
native.close()
console.log(JSON.stringify({ revision: Bun.revision, cli: false }))
`)
  const child = Bun.spawn([runtime, join(root, "runtime.ts"), "argument with spaces"], { env: { ...process.env, BUN_BE_BUN: undefined }, stdout: "pipe", stderr: "pipe" })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  assert.equal(code, 0, stderr)
  console.log(`Script execution, computed eval, JIT, TypeScript Worker, SQLite, XML, HTMLRewriter and FFI verified: ${stdout.trim()}`)
}
