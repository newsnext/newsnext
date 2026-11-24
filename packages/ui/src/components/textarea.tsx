import type { ComponentProps } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { Textarea as PrimitiveTextarea } from "@ui-sdk/solid/textarea"
import { omit } from "solid-js"
import { controlFocusStyle, controlInvalidStyle } from "../lib/control-style"

function Textarea(props: ComponentProps<"textarea">) {
  const rest = omit(props, "class", "value", "defaultValue", "style", "onSubmit")
  return (
    <PrimitiveTextarea
      value={props.value === undefined ? undefined : String(props.value)}
      style={props.style || undefined}
      defaultValue={props.defaultValue === undefined ? undefined : String(props.defaultValue)}
      class={cn(`flex field-sizing-content min-h-16 w-full resize-none rounded-xl border border-transparent bg-foreground/5 px-3 py-3 text-base transition-colors outline-none placeholder:text-muted-foreground ${controlFocusStyle} disabled:cursor-not-allowed disabled:opacity-50 ${controlInvalidStyle} md:text-sm`, props.class)}
      {...rest}
    />
  )
}
export { Textarea }
