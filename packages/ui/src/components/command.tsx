import type { CommandInputProps as CommandinputProps } from "@newsnext/cmdk"
import type { ComponentProps } from "@solidjs/web"
import { CommandEmpty as CommandEmptyPrimitive, CommandGroup as CommandGroupPrimitive, CommandInput as Commandinput, CommandItem as CommandItemPrimitive, CommandList as CommandListPrimitive, CommandRoot } from "@newsnext/cmdk"
import { PhMagnifyingGlassIcon as MagnifyingGlassIcon } from "@newsnext/ui/components/icons"
import { InputGroup, InputGroupAddon } from "@newsnext/ui/components/input-group"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const commandStyle = tv({
  base: "flex size-full flex-col overflow-hidden rounded-3xl bg-background p-1 text-foreground",
})
const commandInputWrapperStyle = tv({
  base: "p-1 pb-0",
})
const commandInputGroupStyle = tv({
  base: "h-9 bg-input/30",
})
const commandInputStyle = tv({
  base: "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
})
const commandListStyle = tv({
  base: "max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none",
})
const commandEmptyStyle = tv({
  base: "py-6 text-center text-sm",
})
const commandGroupStyle = tv({
  base: "overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-2 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
})
const commandItemStyle = tv({
  base: "relative flex cursor-default items-center gap-2 rounded-lg px-3 py-2 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-2xl data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-muted data-[selected=true]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[selected=true]:*:[svg]:text-foreground",
})
function Command(props: ComponentProps<typeof CommandRoot>) {
  const rest = omit(props, "class")
  return (<CommandRoot data-slot="command" class={commandStyle({ class: cn(props.class) })} {...rest} />)
}
interface CommandInputProps extends CommandinputProps {
  inputGroupClassName?: string
  wrapperClassName?: string
}
function CommandInput(props: CommandInputProps) {
  const rest = omit(props, "class", "inputGroupClassName", "wrapperClassName")
  return (
    <div data-slot="command-input-wrapper" class={commandInputWrapperStyle({ class: cn(props.wrapperClassName) })}>
      <InputGroup class={commandInputGroupStyle({ class: cn(props.inputGroupClassName) })}>
        <Commandinput data-slot="command-input" class={commandInputStyle({ class: cn(props.class) })} {...rest} />
        <InputGroupAddon>
          <MagnifyingGlassIcon class="size-4 shrink-0 opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
function CommandList(props: ComponentProps<typeof CommandListPrimitive>) {
  const rest = omit(props, "class", "ref")
  const scrollRef = useOverlayScrollbars()
  return (<CommandListPrimitive ref={[scrollRef, props.ref]} data-slot="command-list" class={commandListStyle({ class: cn(props.class) })} {...rest} />)
}
function CommandEmpty(props: ComponentProps<typeof CommandEmptyPrimitive>) {
  const rest = omit(props, "class")
  return (<CommandEmptyPrimitive data-slot="command-empty" class={commandEmptyStyle({ class: cn(props.class) })} {...rest} />)
}
function CommandGroup(props: ComponentProps<typeof CommandGroupPrimitive>) {
  const rest = omit(props, "class")
  return (<CommandGroupPrimitive data-slot="command-group" class={commandGroupStyle({ class: cn(props.class) })} {...rest} />)
}
function CommandItem(props: ComponentProps<typeof CommandItemPrimitive>) {
  const rest = omit(props, "class", "children")
  return (
    <CommandItemPrimitive data-slot="command-item" class={commandItemStyle({ class: cn(props.class) })} {...rest}>
      {props.children}
    </CommandItemPrimitive>
  )
}
export { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList }
