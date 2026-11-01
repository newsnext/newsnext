import {
  createFormControlInput as _createFormControlInput,
} from "@solid-primitives/a11y"

export type { CreateFormControlInputProps as CreateFormControlFieldProps } from "@solid-primitives/a11y"

export const FORM_CONTROL_FIELD_PROP_NAMES = [
  "id",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
] as const

export function createFormControlField(
  props: Parameters<typeof _createFormControlInput>[0] = {},
) {
  return _createFormControlInput(props)
}
