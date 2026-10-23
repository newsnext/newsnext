import { Database as SQLite } from "bun:sqlite"
import { mkdir, realpath } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/bun-sqlite"
import historySchema from "./schema.sql" with { type: "text" }
import { schemaMetadata } from "./tables.ts"

export type Orm = ReturnType<typeof drizzle>
export const SCHEMA_VERSION = 21

// Hold an OS-managed SQLite lock separately from the application transactions.
// Never unlink this file: replacing its inode would let two writers own it.
export async function acquireWriter(path: string) {
  await mkdir(dirname(path), { recursive: true })
  let canonical: string
  try {
    canonical = await realpath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    canonical = join(await realpath(dirname(path)), basename(path))
  }
  const lock = new SQLite(`${canonical}.writer-lock`, { create: true })
  try {
    lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE")
    return lock
  } catch (error) {
    lock.close()
    if ((error as { code?: string }).code === "SQLITE_BUSY") {
      throw Object.assign(new Error(`Database is already open for writing in another process (daemon already running): ${path}`, { cause: error }), { code: "ELOCKED" })
    }
    throw error
  }
}

export async function connect(path: string, readonly = false) {
  if (!readonly) await mkdir(dirname(path), { recursive: true })
  const client = new SQLite(path, { readonly, create: !readonly, strict: true })
  try {
    client.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; ${readonly ? "PRAGMA query_only = 1;" : "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;"}`)
    return { client, db: drizzle({ client }) }
  } catch (error) {
    client.close()
    throw error
  }
}

export function initializeHistory(client: SQLite, create: boolean) {
  const db = drizzle({ client })
  const existing = client.query("SELECT name FROM sqlite_schema WHERE name = 'schema_metadata'").get()
  if (!existing) {
    if (!create) throw new Error("History database has no schema metadata")
    const other = client.query("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1").get()
    if (other) throw new Error("Refusing to initialize a nonempty, unversioned database")
    client.transaction(() => {
      client.exec(historySchema)
      db.insert(schemaMetadata).values({ id: 1, version: SCHEMA_VERSION, createdAt: Date.now() }).run()
    }).immediate()
  }
  const row = db.select({ version: schemaMetadata.version }).from(schemaMetadata).where(eq(schemaMetadata.id, 1)).get()
  if (row?.version !== SCHEMA_VERSION) throw new Error(`Unsupported history schema version ${row?.version}; expected ${SCHEMA_VERSION}`)
}

export function writeTransaction<T>(client: SQLite, fn: (db: Orm) => T extends PromiseLike<unknown> ? never : T): T {
  if (fn.constructor.name === "AsyncFunction") throw new TypeError("Database transactions must be synchronous")
  return client.transaction(() => {
    const result = fn(drizzle({ client }))
    if (result instanceof Promise) throw new TypeError("Database transactions must be synchronous")
    return result
  }).immediate()
}
