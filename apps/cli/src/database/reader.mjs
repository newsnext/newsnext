import { parentPort, workerData } from "node:worker_threads"
import { connect } from "./connection.ts"
import { searchHistory } from "./search.ts"

const opened = connect(workerData.database, true)
void opened.catch(() => {})
parentPort.on("message", async (message) => {
  if (message.type === "close") {
    try {
      await (await opened).client.close()
    } finally {
      parentPort.close()
    }
    return
  }
  try {
    const { db } = await opened
    parentPort.postMessage({ id: message.id, result: await searchHistory(db, message.cards, message.query) })
  } catch (error) {
    parentPort.postMessage({ id: message.id, error: { code: "DATABASE_ERROR", message: error instanceof Error ? error.message : String(error) } })
  }
})
