import type { Accessor } from "solid-js"
import type { ItemReadIdentity } from "@/lib/read-items"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"
import { daemonCall } from "@/lib/daemon"
import { subscribeDaemonEvent } from "@/lib/daemon-events"
import { ItemReadState } from "@/lib/read-items"

const readItems = new ItemReadState({
  read: (feedId, itemIds, signal) => daemonCall<string[]>("app.readItems", { feedId, itemIds }, { signal }),
  mark: identity => daemonCall<void>("app.markItemRead", identity, { signal: AbortSignal.timeout(15000) }),
  reportError: console.error,
})
subscribeDaemonEvent("itemsRead", batch => readItems.receive(batch))
subscribeDaemonEvent("itemsRead.cleared", () => readItems.refresh())
subscribeDaemonEvent("reconnected", () => readItems.refresh())

export const ItemReadStateContext = createContext(readItems)

export function useItemRead(identity: Accessor<ItemReadIdentity | undefined>): { read: Accessor<boolean>, mark: (identity: ItemReadIdentity | undefined) => void } {
  const state = useContext(ItemReadStateContext)
  const [read, setRead] = createSignal(false)
  // Refreshed rows can carry the same identity while a lookup is still pending.
  const target = createMemo(identity, {
    equals: (previous, next) => previous?.feedId === next?.feedId && previous?.itemId === next?.itemId,
  })
  createEffect(target, (value) => {
    if (value) return state.observe(value, setRead)
    setRead(false)
  })
  return { read, mark: useMarkItemRead() }
}

/** Mark explicit opens without registering a read-status observer. */
export function useMarkItemRead(): (identity: ItemReadIdentity | undefined) => void {
  const state = useContext(ItemReadStateContext)
  return (identity) => {
    if (identity) void state.mark(identity).catch(console.error)
  }
}
