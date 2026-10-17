/** Accepts readiness only from the current document, including after reload. */
export class WindowReadiness {
  state: "loading" | "ready" | "failed" | "closed" = "loading"
  private documentId?: string
  private timer?: ReturnType<typeof setTimeout>
  private readonly ready: () => void
  private readonly failed: (error: Error) => void

  constructor(ready: () => void, failed: (error: Error) => void) {
    this.ready = ready
    this.failed = failed
  }

  start(documentId?: string): void {
    if (this.state === "closed") return
    clearTimeout(this.timer)
    this.documentId = documentId
    this.state = "loading"
    this.timer = setTimeout(() => {
      this.state = "failed"
      this.failed(new Error("The NewsNext page did not finish rendering. Open NewsNext again to retry."))
    }, 30000)
  }

  complete(documentId: string, error?: string): void {
    if (this.state !== "loading" || documentId !== this.documentId) return
    clearTimeout(this.timer)
    if (error) {
      this.state = "failed"
      this.failed(new Error(error))
    } else {
      this.state = "ready"
      this.ready()
    }
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.state = "closed"
    this.documentId = undefined
  }
}
