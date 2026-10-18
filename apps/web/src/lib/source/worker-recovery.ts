export interface BrowserConnection {
  workers: { id: string, browser: string }[]
  workerId?: string
}

export function getWorkerRecovery(desktop: boolean, workerId: string, connection?: BrowserConnection) {
  if (desktop) return { kind: "external-browser" as const }
  if (connection?.workers.some(worker => worker.id === workerId)) return { kind: "retry" as const }
  const workers = connection?.workers.filter(worker => worker.id !== workerId && (!connection.workerId || worker.id === connection.workerId)) ?? []
  return { kind: "browser" as const, workers }
}
