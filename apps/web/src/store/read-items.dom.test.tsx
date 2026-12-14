/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { expect, it, vi } from "bun:test"
import { daemonCall } from "@/lib/daemon"
import { ItemReadState } from "@/lib/read-items"
import { ItemReadStateContext, useItemRead } from "./read-items"

vi.mock("@/lib/daemon", () => ({ daemonCall: vi.fn(), daemonEvents: new EventTarget() }))

it("renders content while read lookup is pending and retains row DOM on read updates", async () => {
  let complete!: (urls: string[]) => void
  const read = vi.fn((_feedId: string, _urls: string[], _signal: AbortSignal) => new Promise<string[]>((resolve) => {
    complete = resolve
  }))
  const mark = vi.fn(async () => {})
  const state = new ItemReadState({ read, mark, reportError: vi.fn() })
  const mounted = vi.fn()
  function Row(props: { url: string }) {
    const item = useItemRead(() => ({ feedId: "feed", itemId: props.url }))
    mounted()
    return <a href={props.url} data-read={item.read() ? "true" : undefined}><span>Readable immediately</span></a>
  }
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <ItemReadStateContext value={state}>
      <Row url="https://example.com/one" />
      <Row url="https://example.com/two" />
    </ItemReadStateContext>
  ), root)
  try {
    flush()
    await resolve(() => undefined)
    flush()
    const links = [...root.querySelectorAll("a")]
    const content = [...root.querySelectorAll("span")]
    expect(links).toHaveLength(2)
    expect(root.textContent).toBe("Readable immediatelyReadable immediately")
    expect(read).toHaveBeenCalledOnce()
    state.receive({ feedId: "feed", itemIds: ["https://example.com/one"] })
    flush()
    expect(links[0]!.getAttribute("data-read")).toBe("true")
    expect(links[1]!.hasAttribute("data-read")).toBe(false)
    complete([])
    await Promise.resolve()
    flush()
    expect(links[0]!.getAttribute("data-read")).toBe("true")
    expect([...root.querySelectorAll("span")]).toEqual(content)
    expect(mounted).toHaveBeenCalledTimes(2)
    expect(daemonCall).not.toHaveBeenCalled()
  } finally {
    dispose()
    root.remove()
  }
})
