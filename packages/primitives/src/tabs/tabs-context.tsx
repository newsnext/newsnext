import type { Accessor, Setter } from "solid-js"
import type { SingleSelectListState } from "../list/index.ts"

import type { Orientation } from "../utils/index.ts"
import type { TabsActivationMode } from "./types.ts"
import {

  createContext,

  useContext,
} from "solid-js"

export interface TabsContextValue {
  isDisabled: Accessor<boolean>
  orientation: Accessor<Orientation>
  activationMode: Accessor<TabsActivationMode>
  triggerId: (value: string) => string | undefined
  contentId: (value: string) => string | undefined
  registerTriggerId: (value: string, id: string) => () => void
  registerContentId: (value: string, id: string) => () => void
  listState: Accessor<SingleSelectListState>
  selectedTab: Accessor<HTMLElement | undefined>
  setSelectedTab: Setter<HTMLElement | undefined>
  generateTriggerId: (value: string) => string
  generateContentId: (value: string) => string
}

export const TabsContext = createContext<TabsContextValue>()

export function useTabsContext() {
  const context = useContext(TabsContext)

  if (context === undefined) {
    throw new Error(
      "[kobalte]: `useTabsContext` must be used within a `Tabs` component",
    )
  }

  return context
}
