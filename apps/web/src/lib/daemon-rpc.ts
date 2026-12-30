import type { CardSocketInput, CardSocketResponse, RPCMethod, WebRPCError } from "@newsnext/internal-contracts/rpc"
import type { LiveCardSummary, FeedEntry } from "@newsnext/sdk/models"
import { createId } from "@newsnext/application/id"
import { MAX_CARD_ID_LENGTH, MAX_CARD_IDS, MAX_READ_ITEM_BATCH } from "@newsnext/internal-contracts/web-limits"

export interface DaemonCallOptions {
  signal?: AbortSignal
  /** Local reference only. Neither transport sends the array back to the daemon. */
  previousItems?: FeedEntry[]
}

export function rpcError({ message, code, loginUrl, diagnostics }: WebRPCError): Error {
  return Object.assign(new Error(message), { code, loginUrl, diagnostics })
}

type ReadCall = Extract<CardSocketInput, { type: "call" }>
export type ReadReply = Extract<CardSocketResponse, { result: unknown }>

// TanStack owns the arrays. A replaced array with no digest gets a full read.
const itemHashes = new WeakMap<FeedEntry[], string>()

export function validCardId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_CARD_ID_LENGTH
}

function exactFields<Key extends string>(value: unknown, ...keys: Key[]): value is Record<Key, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => actual.includes(key))
}

// Invalid batches must go through HTTP validation without closing the event stream.
export function socketRead(method: RPCMethod, params: unknown, previousItems?: FeedEntry[]): ReadCall | undefined {
  if (method === "app.readItems" && exactFields(params, "feedId", "itemIds")) {
    const { feedId, itemIds } = params
    if (typeof feedId !== "string" || !feedId || !Array.isArray(itemIds) || itemIds.length > MAX_READ_ITEM_BATCH)
      return
    for (const id of itemIds) {
      if (typeof id !== "string" || !id)
        return
    }
    return { type: "call", id: createId(), method, params: { feedId, itemIds } }
  }
  if (method !== "app.action" || !exactFields(params, "name", "input"))
    return
  const { name, input } = params
  if (name === "liveCard.readSummaries" && exactFields(input, "cardIds")) {
    const { cardIds } = input
    if (!Array.isArray(cardIds) || cardIds.length > MAX_CARD_IDS)
      return
    const seen = new Set<string>()
    for (const id of cardIds) {
      if (!validCardId(id) || seen.has(id))
        return
      seen.add(id)
    }
    return { type: "call", id: createId(), method, params: { name, input: { cardIds } } }
  }
  if ((name === "liveCard.readSnapshot" || name === "liveCard.load") && exactFields(input, "cardId") && validCardId(input.cardId))
    return { type: "call", id: createId(), method, params: { name, input: { cardId: input.cardId } }, knownItems: previousItems && itemHashes.get(previousItems) }
}

function isSummary(value: string | LiveCardSummary): value is LiveCardSummary {
  return typeof value === "object" && typeof value?.cardId === "string" && !("content" in value)
}

export function socketResult(call: ReadCall, { result, itemsHash }: ReadReply, previousItems?: FeedEntry[]) {
  // Go sends homogeneous batches. The first entry distinguishes IDs from
  // summaries without walking the entire response before the caller uses it.
  if (call.method === "app.readItems") {
    if (!Array.isArray(result) || (result.length > 0 && typeof result[0] !== "string"))
      throw new Error("Invalid read status response")
    return result
  }
  if (call.params.name === "liveCard.readSummaries") {
    if (!Array.isArray(result) || (result.length > 0 && !isSummary(result[0]!)))
      throw new Error("Invalid LiveCard summaries")
    return result
  }
  if (Array.isArray(result) || result.cardId !== call.params.input.cardId)
    throw new Error("Mismatched LiveCard response")
  if (result.content === null)
    return result
  const { items } = result.content
  if (items === undefined && previousItems && itemsHash && "knownItems" in call && call.knownItems === itemsHash)
    return { ...result, content: { ...result.content, items: previousItems } }
  if (!Array.isArray(items))
    throw new Error("Missing LiveCard items")
  if (itemsHash)
    itemHashes.set(items, itemsHash)
  return result
}
