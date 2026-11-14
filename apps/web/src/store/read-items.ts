import type { Accessor } from "solid-js"
import { createContext, createEffect, createSignal, useContext } from "solid-js"
import { daemonCall } from "@/lib/daemon"
import { subscribeDaemonEvent } from "@/lib/daemon-events"
import { ItemReadState } from "@/lib/read-items"

const readItems = new ItemReadState({
  read: (urls, signal) => daemonCall<string[]>("app.readItems", { urls }, signal),
  mark: url => daemonCall<void>("app.markItemRead", { url }, AbortSignal.timeout(15000)),
  reportError: console.error,
})
subscribeDaemonEvent("itemsRead", urls => readItems.receive(urls))
subscribeDaemonEvent("reconnected", () => readItems.refresh())

export const ItemReadStateContext = createContext(readItems)

export function useItemRead(url: Accessor<string>): { read: Accessor<boolean>, mark: (url: string) => void } {
  const state = useContext(ItemReadStateContext)
  const [read, setRead] = createSignal(false)
  createEffect(url, address => state.observe(address, setRead))
  return { read, mark: useMarkItemRead() }
}

/** Mark explicit opens without registering a read-status observer. */
export function useMarkItemRead(): (url: string) => void {
  const state = useContext(ItemReadStateContext)
  return url => void state.mark(url).catch(console.error)
}
