import { parentPort, workerData } from "node:worker_threads"
import { DatabaseStore } from "./store.ts"

function failure(error) {
  return { code: typeof error?.code === "string" ? error.code : "DATABASE_ERROR", message: error instanceof Error ? error.message : String(error) }
}

let store
try {
  store = await DatabaseStore.open(workerData.database, workerData.options)
} catch (error) {
  parentPort.postMessage({ type: "error", error: failure(error) })
  parentPort.close()
}

if (store) {
  parentPort.on("message", (message) => {
    if (message.type === "close") {
      try {
        store.close()
      } finally {
        parentPort.close()
      }
      return
    }
    try {
      const result = store[message.method](...message.args)
      parentPort.postMessage({ id: message.id, result })
    } catch (error) {
      parentPort.postMessage({ id: message.id, error: failure(error) })
    }
  })
  parentPort.postMessage({ type: "ready" })
}
