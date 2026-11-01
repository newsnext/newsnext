import type { ValidComponent } from "@solidjs/web"
import type { PolymorphicProps } from "../polymorphic/index.tsx"
import type { FormControlDataSet } from "./form-control-context.tsx"

import { createEffect, merge } from "solid-js"
import { Polymorphic } from "../polymorphic/index.tsx"
import {

  useFormControlContext,
} from "./form-control-context.tsx"

export interface FormControlDescriptionOptions {}

export interface FormControlDescriptionCommonProps {
  id: string
}

export interface FormControlDescriptionRenderProps
  extends FormControlDescriptionCommonProps,
  FormControlDataSet {}

export type FormControlDescriptionProps = FormControlDescriptionOptions
  & Partial<FormControlDescriptionCommonProps>

/**
 * The description that gives the user more information on the form control.
 */
export function FormControlDescription<T extends ValidComponent = "div">(
  props: PolymorphicProps<T, FormControlDescriptionProps>,
) {
  const context = useFormControlContext()

  const mergedProps = merge(
    {
      get id() {
        return context.generateId("description")
      },
    },
    props as FormControlDescriptionProps,
  )

  createEffect(
    () => mergedProps.id!,
    id => context.registerDescription(id),
  )

  return (
    <Polymorphic<FormControlDescriptionRenderProps>
      as="div"
      {...context.dataset()}
      {...mergedProps}
    />
  )
}
