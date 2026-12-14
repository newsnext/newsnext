import type { ActionInput } from "@newsnext/sdk"
import { browser } from "@wxt-dev/browser"

export type PageSelector = ActionInput<"browser.readPage">["selectors"][number]

export async function readPage(url: string, selectors: PageSelector[], signal: AbortSignal): Promise<unknown> {
  const expected = new URL(url)
  if (!["http:", "https:"].includes(expected.protocol) || expected.username || expected.password)
    throw new Error("Invalid page URL")
  if (!Array.isArray(selectors) || selectors.length < 1 || selectors.length > 32 || selectors.some(query => typeof query.select !== "string" || query.select.length > 1024))
    throw new Error("Invalid page selectors")
  signal.throwIfAborted()
  const tabs = await browser.tabs.query({})
  const matches = tabs.filter(tab => tab.url === expected.href && tab.id !== undefined)
  if (matches.length !== 1) throw new Error(matches.length ? "Multiple matching pages are open; keep one matching tab" : "Open the page in the selected browser first")
  const tabId = matches[0]!.id!
  const [execution] = await browser.scripting.executeScript({
    target: { tabId },
    args: [expected.href, selectors],
    func: (address: string, queries: PageSelector[]) => {
      if (location.href !== address) throw new Error("Page changed while reading")
      let remaining = 128 * 1024
      let truncated = false
      const values = queries.map((query) => {
        const elements = document.querySelectorAll(query.select)
        const count = Math.min(elements.length, query.all ? 100 : 1)
        if (query.all && elements.length > count) truncated = true
        const results: string[] = []
        for (let index = 0; index < count; index++) {
          const element = elements[index]!
          const value = query.attr ? element.getAttribute(query.attr) ?? "" : query.content === "html" ? element.innerHTML : element.textContent?.trim() ?? ""
          const length = Math.min(remaining, 16 * 1024)
          const bounded = value.slice(0, length)
          if (bounded.length < value.length) truncated = true
          remaining -= bounded.length
          results.push(bounded)
        }
        return results
      })
      return { url: location.href, title: document.title.slice(0, 1024), values, truncated }
    },
  })
  signal.throwIfAborted()
  const current = await browser.tabs.get(tabId)
  if (current.url !== expected.href || execution?.result?.url !== expected.href) throw new Error("Page changed while reading")
  return execution.result
}

export async function openLogin(url: string, signal: AbortSignal): Promise<Record<string, never>> {
  const parsed = new URL(url)
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("Invalid login URL")
  signal.throwIfAborted()
  await browser.tabs.create({ url: parsed.href, active: true })
  return {}
}
