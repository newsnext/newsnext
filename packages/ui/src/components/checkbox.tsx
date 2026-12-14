import type { ComponentProps } from "@solidjs/web"
import { PhCheckIcon as CheckIcon } from "@newsnext/ui/components/icons"
import { cn } from "@newsnext/ui/lib/utils"
import { Checkbox as PrimitiveCheckbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox"
import { omit } from "solid-js"
import { controlFocusStyle, controlInvalidStyle } from "../lib/control-style"

function Checkbox(props: Omit<ComponentProps<typeof PrimitiveCheckbox>, "class"> & { class?: string }) {
  return (
    <PrimitiveCheckbox {...omit(props, "class")} class={cn(`peer relative flex size-4 shrink-0 items-center justify-center rounded-[6px] border border-input bg-transparent p-0 text-inherit transition-shadow outline-none group-has-disabled/field:opacity-50 ${controlFocusStyle} data-disabled:cursor-not-allowed data-disabled:opacity-50 ${controlInvalidStyle} aria-invalid:aria-checked:border-primary dark:bg-input/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary`, props.class)}>
      <span data-slot="checkbox-control" class="absolute inset-0 after:absolute after:-inset-x-3 after:-inset-y-2 flex items-center justify-center rounded-[inherit]">
        <CheckboxIndicator class="grid place-content-center text-current transition-none [&>svg]:size-3.5">
          <CheckIcon />
        </CheckboxIndicator>
      </span>
    </PrimitiveCheckbox>
  )
}
export { Checkbox }
