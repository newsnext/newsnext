import type { JSX, ValidComponent } from "@solidjs/web"
import type { ElementOf, PolymorphicProps } from "../polymorphic/index.tsx"
import type { RadioGroupItemDataSet } from "./radio-group-item-context.tsx"

import { merge, omit } from "solid-js"
import {

  Polymorphic,

} from "../polymorphic/index.tsx"
import { callHandler } from "../utils/index.ts"
import {

  useRadioGroupItemContext,
} from "./radio-group-item-context.tsx"

export interface RadioGroupItemControlOptions {}

export interface RadioGroupItemControlCommonProps<
  T extends HTMLElement = HTMLElement,
> {
  id: string
  onClick: JSX.EventHandlerUnion<T, MouseEvent>
  onKeyDown: JSX.EventHandlerUnion<T, KeyboardEvent>
}

export interface RadioGroupItemControlRenderProps
  extends RadioGroupItemControlCommonProps,
  RadioGroupItemDataSet {}

export type RadioGroupItemControlProps<
  T extends ValidComponent | HTMLElement = HTMLElement,
> = RadioGroupItemControlOptions
  & Partial<RadioGroupItemControlCommonProps<ElementOf<T>>>

/**
 * The element that visually represents a radio button.
 */
export function RadioGroupItemControl<T extends ValidComponent = "div">(
  props: PolymorphicProps<T, RadioGroupItemControlProps<T>>,
) {
  const context = useRadioGroupItemContext()

  const mergedProps = merge(
    {
      get id() {
        return context.generateId("control")
      },
    },
    props as RadioGroupItemControlProps,
  )

  const others = omit(mergedProps, "onClick", "onKeyDown")

  const onClick: JSX.EventHandlerUnion<any, MouseEvent> = (e) => {
    callHandler(e, mergedProps.onClick)

    context.select()
    context.inputRef()?.focus({ preventScroll: true })
  }

  const onKeyDown: JSX.EventHandlerUnion<any, KeyboardEvent> = (e) => {
    callHandler(e, mergedProps.onKeyDown)

    if (e.key === " ") {
      context.select()
      context.inputRef()?.focus({ preventScroll: true })
    }
  }

  return (
    <Polymorphic<RadioGroupItemControlRenderProps>
      as="div"
      onClick={onClick}
      onKeyDown={onKeyDown}
      {...context.dataset()}
      {...others}
    />
  )
}
