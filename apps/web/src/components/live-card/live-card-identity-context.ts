import type { Color } from "@newsnext/sdk/models"
import type { CardIdentity } from "@/lib/card-presentation"
import { createContext, use } from "react"

interface LiveCardIdentity extends CardIdentity {
  color: Color
  loadedPictures?: readonly string[]
}

export const LiveCardIdentityContext = createContext<LiveCardIdentity | undefined>(undefined)

export function useLiveCardIdentity(): LiveCardIdentity {
  const identity = use(LiveCardIdentityContext)
  if (!identity) throw new Error("LiveCardIdentityContext is missing")
  return identity
}
