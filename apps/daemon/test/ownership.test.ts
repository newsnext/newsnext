import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"
import { ensureDaemon } from "../scripts/dev-service.ts"
import { configFor } from "../src/config.ts"
import { startDaemon } from "../src/daemon.ts"
import { Database } from "../src/database/index.ts"
import { endpointPath } from "../src/ipc.ts"
import { stopDaemon } from "../src/service.ts"
import { eventually, write } from "./helpers.ts"

it("keeps ownership during a process pause and releases it after a crash", { timeout: 20000, skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-owner-"))
  const database = join(root, "history.db")
  const child = spawn(process.execPath, ["-e", `
    import { Database } from './src/database/index.ts';
    await Database.open(process.argv[1], { create: true });
    process.stdout.write('owned');
    setInterval(() => {}, 1000);
  `, database], { stdio: ["ignore", "pipe", "pipe"] })
  const exited = once(child, "close")
  try {
    await once(child.stdout, "data")
    await expect(Database.open(database)).rejects.toMatchObject({ code: "ELOCKED", message: expect.stringContaining("another process") })
    const alias = join(root, "alias.db")
    await symlink(database, alias)
    await expect(Database.open(alias)).rejects.toThrow(/another process/)
    const reader = await Database.open(database, { readonly: true })
    await reader.close()
    child.kill("SIGSTOP")
    await expect(Database.open(database)).rejects.toThrow(/another process/)
    child.kill("SIGKILL")
    await exited
    const next = await Database.open(database)
    await next.close()
  } finally {
    child.kill("SIGKILL")
    await exited
    await rm(root, { recursive: true, force: true })
  }
})

it("releases the database after IPC startup fails", { timeout: 15000, skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-owner-"))
  const database = join(root, "history.db")
  const name = `newsnext-owner-${randomUUID()}`
  const endpoint = endpointPath(name)
  try {
    await write(endpoint, "occupied")
    await expect(startDaemon({ database, root, endpoint, create: true })).rejects.toThrow(/not a socket/)
    await rm(endpoint)
    const config = configFor(database, endpoint, { root })
    const status = await ensureDaemon(config, resolve("dist/daemon.js"), name) as { pid: number }
    expect(status.pid).not.toBe(process.pid)
  } finally {
    await stopDaemon(endpoint)
    await rm(endpoint, { force: true })
    await rm(root, { recursive: true, force: true })
  }
})

it("concurrent auto-start callers connect to the same initializing daemon", { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-autostart-"))
  const name = `newsnext-autostart-${randomUUID()}`
  const config = configFor(join(root, "history.db"), endpointPath(name), { root, create: true })
  try {
    await write(join(root, "sources/slow.mjs"), `
      await new Promise(resolve => setTimeout(resolve, 800));
      export default { title: 'Slow', color: 'slate', sources: {} };
    `)
    const results = await Promise.all(Array.from({ length: 3 }, () => ensureDaemon(config, resolve("dist/daemon.js"), name))) as { pid: number }[]
    expect(new Set(results.map(result => result.pid)).size).toBe(1)
    expect(results[0]!.pid).not.toBe(process.pid)
    expect((await ensureDaemon(config, resolve("dist/daemon.js"), name) as { pid: number }).pid).toBe(results[0]!.pid)
  } finally {
    await stopDaemon(config.endpoint)
    await rm(root, { recursive: true, force: true })
  }
})

it("retries auto-start while a previous owner is releasing the database", { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-autostart-"))
  const name = `newsnext-autostart-${randomUUID()}`
  const config = configFor(join(root, "history.db"), endpointPath(name), { root, create: true })
  const owner = await Database.open(config.database, { create: true })
  let released = false
  try {
    const pending = ensureDaemon(config, resolve("dist/daemon.js"), name)
    // Handle rejection while waiting for the first candidate to report contention.
    void pending.catch(() => {})
    await eventually(async () => (await readFile(join(config.logs, "startup.log"), "utf8").catch(() => "")).includes("another process"))
    await owner.close()
    released = true
    const status = await pending as { pid: number }
    expect(status.pid).not.toBe(process.pid)
  } finally {
    if (!released) await owner.close()
    await stopDaemon(config.endpoint)
    await rm(root, { recursive: true, force: true })
  }
})
