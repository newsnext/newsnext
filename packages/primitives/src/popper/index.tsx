import type { PopperArrowCommonProps, PopperArrowOptions, PopperArrowProps, PopperArrowRenderProps } from "./popper-arrow.tsx"
import type { PopperPositionerCommonProps, PopperPositionerOptions, PopperPositionerProps, PopperPositionerRenderProps } from "./popper-positioner.tsx"
import type { PopperRootOptions, PopperRootProps } from "./popper-root.tsx"
import {
  PopperArrow as Arrow,

} from "./popper-arrow.tsx"
import {
  PopperContext as Context,
  usePopperContext,
} from "./popper-context.tsx"
import {

  PopperPositioner as Positioner,
} from "./popper-positioner.tsx"
import {

  PopperRoot as Root,
} from "./popper-root.tsx"

export type {
  PopperArrowCommonProps,
  PopperArrowOptions,
  PopperArrowProps,
  PopperArrowRenderProps,
  PopperPositionerCommonProps,
  PopperPositionerOptions,
  PopperPositionerProps,
  PopperPositionerRenderProps,
  PopperRootOptions,
  PopperRootProps,
}
export { Arrow, Context, Positioner, Root }

export const Popper = Object.assign(Root, {
  Arrow,
  Context,
  usePopperContext,
  Positioner,
})

/**
 * API will most change
 */
export {
  type PopperContextValue,
  usePopperContext,
} from "./popper-context.tsx"
