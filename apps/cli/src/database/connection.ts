import { mkdir, stat } from "node:fs/promises"
import { dirname } from "node:path"
import { Database as TursoDatabase } from "@tursodatabase/database"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/tursodatabase/database"
import historySchema from "./schema.sql" with { type: "text" }
import { schemaMetadata } from "./tables.ts"

export type Orm = ReturnType<typeof drizzle> | Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0]
export const SCHEMA_VERSION = 19

export async function connect(path: string, readonly = false) {
  if (!readonly) await mkdir(dirname(path), { recursive: true })
  const client = new TursoDatabase(path, { readonly, fileMustExist: readonly, timeout: 5000, experimental: ["index_method"] })
  try {
    await client.connect()
    await client.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; ${readonly ? "PRAGMA query_only = 1;" : "PRAGMA synchronous = FULL;"}`)
    return { client, db: drizzle({ client }) }
  } catch (error) {
    await client.close()
    if (error instanceof Error && error.message.includes("File is locked by another process")) {
      throw Object.assign(new Error(`Database is already open for writing in another process: ${path}`, { cause: error }), { code: "ELOCKED" })
    }
    throw error
  }
}

export async function initializeHistory(client: TursoDatabase, create: boolean) {
  const db = drizzle({ client })
  const existing = await client.get("SELECT name FROM sqlite_schema WHERE name = 'schema_metadata'")
  if (!existing) {
    if (!create) throw new Error("History database has no schema metadata")
    const other = await client.get("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1")
    if (other) throw new Error("Refusing to initialize a nonempty, unversioned database")
    await client.transactionAsync(async (tx) => {
      await tx.exec(historySchema)
      const insert = db.insert(schemaMetadata).values({ id: 1, version: SCHEMA_VERSION, createdAt: Date.now() }).toSQL()
      await tx.run(insert.sql, ...insert.params)
    }).immediate()
  }
  const row = await db.select({ version: schemaMetadata.version }).from(schemaMetadata).where(eq(schemaMetadata.id, 1)).get()
  if (row?.version !== SCHEMA_VERSION) throw new Error(`Unsupported history schema version ${row?.version}; expected ${SCHEMA_VERSION}`)
}

export async function assertOffline(path: string) {
  // A retained Rust ownership file requires an explicit offline handover.
  // Never probe and release a foreign lock before opening another engine.
  try {
    await stat(`${path}.daemon.lock`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  throw new Error("A Rust daemon ownership file exists; use an isolated database copy")
}

export async function writeTransaction<T>(client: TursoDatabase, fn: (db: Orm) => Promise<T>): Promise<T> {
  // The pinned native adapter patch uses transactionAsync internally and
  // honors Drizzle's behavior option. Application code only uses Drizzle APIs.
  return drizzle({ client }).transaction(fn, { behavior: "immediate" })
}
