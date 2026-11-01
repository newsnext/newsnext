import type { Color } from "@newsnext/sdk/models"
import type { CardIdentity } from "@/lib/card-presentation"
import { createContext, useContext } from "solid-js"

interface LiveCardIdentity extends CardIdentity {
  color: Color
  loadedPictures?: readonly string[]
}
export const LiveCardIdentityContext = createContext<LiveCardIdentity | null>(null)
export function useLiveCardIdentity(): LiveCardIdentity {
  const identity = useContext(LiveCardIdentityContext)
  if (!identity)
    throw new Error("LiveCardIdentityContext is missing")
  return identity
}
