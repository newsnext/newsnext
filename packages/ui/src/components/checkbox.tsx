import type { ComponentProps } from "@solidjs/web"
import * as CheckboxPrimitive from "@newsnext/primitives/checkbox"
import { PhCheckIcon as CheckIcon } from "@newsnext/ui/components/icons"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const checkboxStyle = tv({
  base: "peer relative flex size-4 shrink-0 items-center justify-center rounded-[6px] border border-input transition-shadow outline-none group-has-disabled/field:opacity-50 after:absolute after:-inset-x-3 after:-inset-y-2 has-[:focus-visible]:border-ring has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
})
function Checkbox(props: Omit<ComponentProps<typeof CheckboxPrimitive.Root>, "onChange"> & {
  onCheckedChange?: (checked: boolean) => void
}) {
  const rest = omit(props, "class", "onCheckedChange", "aria-label", "aria-labelledby")
  return (
    <CheckboxPrimitive.Root onChange={props.onCheckedChange} data-slot="checkbox" class={checkboxStyle({ class: cn(props.class) })} {...rest}>
      <CheckboxPrimitive.Input aria-label={props["aria-label"]} aria-labelledby={props["aria-labelledby"]} />
      <CheckboxPrimitive.Control data-slot="checkbox-control" class="absolute inset-0 flex items-center justify-center rounded-[inherit]">
        <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" class="grid place-content-center text-current transition-none [&>svg]:size-3.5">
          <CheckIcon />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Control>
    </CheckboxPrimitive.Root>
  )
}
export { Checkbox }
