import type { PopperArrowCommonProps as HoverCardArrowCommonProps, PopperArrowOptions as HoverCardArrowOptions, PopperArrowProps as HoverCardArrowProps, PopperArrowRenderProps as HoverCardArrowRenderProps } from "../popper/index.tsx"
import type { HoverCardContentCommonProps, HoverCardContentOptions, HoverCardContentProps, HoverCardContentRenderProps } from "./hover-card-content.tsx"
import type { HoverCardPortalProps } from "./hover-card-portal.tsx"
import type { HoverCardRootOptions, HoverCardRootProps } from "./hover-card-root.tsx"
import type { HoverCardTriggerCommonProps, HoverCardTriggerOptions, HoverCardTriggerProps, HoverCardTriggerRenderProps } from "./hover-card-trigger.tsx"
import {
  Arrow,

} from "../popper/index.tsx"
import {
  HoverCardContent as Content,

} from "./hover-card-content.tsx"
import {

  HoverCardPortal as Portal,
} from "./hover-card-portal.tsx"
import {

  HoverCardRoot as Root,
} from "./hover-card-root.tsx"
import {

  HoverCardTrigger as Trigger,
} from "./hover-card-trigger.tsx"

export type {
  HoverCardArrowCommonProps,
  HoverCardArrowOptions,
  HoverCardArrowProps,
  HoverCardArrowRenderProps,
  HoverCardContentCommonProps,
  HoverCardContentOptions,
  HoverCardContentProps,
  HoverCardContentRenderProps,
  HoverCardPortalProps,
  HoverCardRootOptions,
  HoverCardRootProps,
  HoverCardTriggerCommonProps,
  HoverCardTriggerOptions,
  HoverCardTriggerProps,
  HoverCardTriggerRenderProps,
}

export { Arrow, Content, Portal, Root, Trigger }

export const HoverCard = Object.assign(Root, {
  Arrow,
  Content,
  Portal,
  Trigger,
})

/**
 * API will most change
 */
export {
  type HoverCardContextValue,
  useHoverCardContext,
} from "./hover-card-context.tsx"
