import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { Input as PrimitiveInput } from "@ui-sdk/solid/input"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { controlFocusStyle, controlInvalidStyle } from "../lib/control-style"

const inputStyle = tv({
  base: `h-9 w-full min-w-0 rounded-3xl border border-transparent bg-foreground/5 px-3 py-1 text-base transition-colors outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground ${controlFocusStyle} disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 ${controlInvalidStyle} md:text-sm`,
  variants: {
    variant: { inline: "h-6 border-transparent bg-transparent px-2 py-0 text-left text-sm leading-none shadow-none hover:bg-background/40 focus-visible:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring/30" },
  },
})
type InputVariant = "default" | "inline"
interface InputProps extends ComponentProps<"input"> {
  onValueChange?: ComponentProps<typeof PrimitiveInput>["onValueChange"]
  variant?: InputVariant
}
function Input(props: InputProps): JSX.Element {
  const rest = omit(props, "class", "type", "variant", "value", "defaultValue", "style")
  return (
    <PrimitiveInput
      type={props.type}
      value={props.value === undefined ? undefined : String(props.value)}
      style={props.style || undefined}
      defaultValue={props.defaultValue === undefined ? undefined : String(props.defaultValue)}
      data-variant={props.variant ?? "default"}
      class={inputStyle({ variant: props.variant === "inline" ? "inline" : undefined, class: cn(props.class) })}
      {...rest}
    />
  )
}
export { Input }
