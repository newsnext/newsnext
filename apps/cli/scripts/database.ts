import { resolve } from "node:path"
import process from "node:process"
import { parseArgs } from "node:util"
import { Database } from "../src/database/index.ts"
import { snapshotDatabase } from "../src/snapshot.ts"

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    db: { type: "string" },
    from: { type: "string" },
  } })
  if (positionals.length !== 1 || !values.db || !["inspect", "snapshot"].includes(positionals[0]!) || (positionals[0] === "snapshot") !== Boolean(values.from))
    throw new Error("Use database.ts inspect --db PATH or database.ts snapshot --from SOURCE --db DESTINATION")
  const database = resolve(values.db)
  if (values.from) {
    console.log(JSON.stringify(await snapshotDatabase(resolve(values.from), database), null, 2))
    return
  }
  const db = await Database.open(database, { readonly: true })
  try {
    console.log(JSON.stringify(await db.inspect(), null, 2))
  } finally {
    await db.close()
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
