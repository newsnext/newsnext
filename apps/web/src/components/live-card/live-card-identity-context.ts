import type { Color } from "@newsnext/sdk/models"
import type { CardIdentity } from "@/lib/feed/card-presentation"
import { createContext, useContext } from "solid-js"

export interface LiveCardIdentity extends CardIdentity {
  color: Color
  appOwnedIcon?: boolean
}
export const LiveCardIdentityContext = createContext<LiveCardIdentity | null>(null)
export function useLiveCardIdentity(): LiveCardIdentity {
  const identity = useContext(LiveCardIdentityContext)
  if (!identity)
    throw new Error("LiveCardIdentityContext is missing")
  return identity
}
