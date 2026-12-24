import type { Color } from "@newsnext/sdk/models"
import type { CardIdentity } from "@/lib/feed/card-presentation"
import { createContext, useContext } from "solid-js"

export interface CardDisplayIdentity extends CardIdentity {
  color: Color
}
export const CardIdentityContext = createContext<CardDisplayIdentity | null>(null)
export function useCardIdentity(): CardDisplayIdentity {
  const identity = useContext(CardIdentityContext)
  if (!identity)
    throw new Error("CardIdentityContext is missing")
  return identity
}
