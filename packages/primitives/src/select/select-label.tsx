import type { JSX, ValidComponent } from "@solidjs/web"
import type { Component } from "solid-js"
import type { FormControlLabelCommonProps, FormControlLabelRenderProps } from "../form-control/index.ts"
import type { ElementOf, PolymorphicProps } from "../polymorphic/index.tsx"

import { omit } from "solid-js"
import {
  FormControlLabel,

} from "../form-control/index.ts"
import { callHandler } from "../utils/index.ts"
import { useSelectContext } from "./select-context.tsx"

export interface SelectLabelOptions {}

export interface SelectLabelCommonProps<T extends HTMLElement = HTMLElement>
  extends FormControlLabelCommonProps<T> {
  onClick: JSX.EventHandlerUnion<T, MouseEvent>
}

export interface SelectLabelRenderProps
  extends SelectLabelCommonProps,
  FormControlLabelRenderProps {}

export type SelectLabelProps<
  T extends ValidComponent | HTMLElement = HTMLElement,
> = SelectLabelOptions & Partial<SelectLabelCommonProps<ElementOf<T>>>

/**
 * The label that gives the user information on the select.
 */
export function SelectLabel<T extends ValidComponent = "span">(
  props: PolymorphicProps<T, SelectLabelProps<T>>,
) {
  const context = useSelectContext()

  const others = omit(props as SelectLabelProps, "onClick")

  const onClick: JSX.EventHandlerUnion<any, MouseEvent> = (e) => {
    callHandler(e, props.onClick)

    if (!context.isDisabled()) {
      context.triggerRef()?.focus()
    }
  }

  return (
    <FormControlLabel<
      Component<Omit<SelectLabelRenderProps, keyof FormControlLabelRenderProps>>
    >
      as="span"
      onClick={onClick}
      {...others}
    />
  )
}
