import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { Input as PrimitiveInput } from "@ui-sdk/solid/input"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { controlFocusStyle, controlInvalidStyle, controlSurfaceStyle, inlineControlStyle } from "../lib/control-style"

const inputStyle = tv({
  base: `${controlSurfaceStyle} w-full py-1 text-base file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground ${controlFocusStyle} disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 ${controlInvalidStyle} md:text-sm`,
  variants: {
    variant: { inline: `${inlineControlStyle} text-sm` },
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
