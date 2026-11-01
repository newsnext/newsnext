import type { TabsContentCommonProps, TabsContentOptions, TabsContentProps, TabsContentRenderProps } from "./tabs-content.tsx"
import type { TabsIndicatorCommonProps, TabsIndicatorOptions, TabsIndicatorProps, TabsIndicatorRenderProps } from "./tabs-indicator.tsx"
import type { TabsListCommonProps, TabsListOptions, TabsListProps, TabsListRenderProps } from "./tabs-list.tsx"
import type { TabsRootCommonProps, TabsRootOptions, TabsRootProps, TabsRootRenderProps } from "./tabs-root.tsx"
import type { TabsTriggerCommonProps, TabsTriggerOptions, TabsTriggerProps, TabsTriggerRenderProps } from "./tabs-trigger.tsx"
import {
  TabsContent as Content,

} from "./tabs-content.tsx"
import {
  TabsIndicator as Indicator,

} from "./tabs-indicator.tsx"
import {
  TabsList as List,

} from "./tabs-list.tsx"
import {
  TabsRoot as Root,

} from "./tabs-root.tsx"
import {

  TabsTrigger as Trigger,
} from "./tabs-trigger.tsx"

export type {
  TabsContentCommonProps,
  TabsContentOptions,
  TabsContentProps,
  TabsContentRenderProps,
  TabsIndicatorCommonProps,
  TabsIndicatorOptions,
  TabsIndicatorProps,
  TabsIndicatorRenderProps,
  TabsListCommonProps,
  TabsListOptions,
  TabsListProps,
  TabsListRenderProps,
  TabsRootCommonProps,
  TabsRootOptions,
  TabsRootProps,
  TabsRootRenderProps,
  TabsTriggerCommonProps,
  TabsTriggerOptions,
  TabsTriggerProps,
  TabsTriggerRenderProps,
}
export { Content, Indicator, List, Root, Trigger }

export const Tabs = Object.assign(Root, {
  Content,
  Indicator,
  List,
  Trigger,
})

/**
 * API will most change
 */
export { type TabsContextValue, useTabsContext } from "./tabs-context.tsx"
