import type { BrowserHttpConnection } from "./http-connection"
import { browser } from "@wxt-dev/browser"

type Transport = Pick<BrowserHttpConnection, "rpc">

export class RadarBadge {
  #timer?: ReturnType<typeof setTimeout>
  #revision = 0
  #request?: { key: string, controller: AbortController, until: number }

  reset(): void {
    clearTimeout(this.#timer)
    this.#revision++
    this.#request?.controller.abort()
    this.#request = undefined
  }

  schedule(transport?: Transport): void {
    clearTimeout(this.#timer)
    const revision = ++this.#revision
    this.#timer = setTimeout(() => {
      void this.#refresh(revision, transport).catch(console.error)
    }, 100)
  }

  async #refresh(revision: number, transport?: Transport): Promise<void> {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (revision !== this.#revision || tab?.id === undefined) return
    const input = { tabId: tab.id, url: tab.url, title: tab.title }
    const key = JSON.stringify(input)
    if (this.#request?.key === key && this.#request.until > Date.now()) return
    this.#request?.controller.abort()
    this.#request = undefined
    let count = 0
    if (transport && tab.url && /^https?:/.test(tab.url)) {
      const controller = new AbortController()
      // Reuse an in-flight lookup and the brief burst of events after navigation.
      const request = { key, controller, until: Infinity }
      this.#request = request
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
        count = (await transport.rpc("browser.badge", input, signal)).count
        request.until = Date.now() + 1000
      } catch {
        request.until = 0
      }
      if (controller.signal.aborted) return
    }
    await browser.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" })
  }
}
