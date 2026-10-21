import type { Color, SourceTextPart } from "@newsnext/sdk/models"
import { createContext, use } from "react"

interface LiveCardIdentity {
  color: Color
  badge?: string
  icon?: string
  titleParts?: SourceTextPart[]
  name: string
}

export const LiveCardIdentityContext = createContext<LiveCardIdentity | undefined>(undefined)

export function useLiveCardIdentity(): LiveCardIdentity {
  const identity = use(LiveCardIdentityContext)
  if (!identity) throw new Error("LiveCardIdentityContext is missing")
  return identity
}
