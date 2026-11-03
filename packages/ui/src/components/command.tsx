import type { CommandInputProps as CommandinputProps } from "@newsnext/cmdk"
import type { ComponentProps } from "@solidjs/web"
import { CommandEmpty as CommandEmptyPrimitive, CommandGroup as CommandGroupPrimitive, CommandInput as Commandinput, CommandItem as CommandItemPrimitive, CommandList as CommandListPrimitive, CommandRoot } from "@newsnext/cmdk"
import { PhMagnifyingGlassIcon as MagnifyingGlassIcon } from "@newsnext/ui/components/icons"
import { InputGroup, InputGroupAddon } from "@newsnext/ui/components/input-group"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"

function Command(props: ComponentProps<typeof CommandRoot>) {
  const rest = omit(props, "class")
  return (<CommandRoot data-slot="command" class={cn("flex size-full flex-col overflow-hidden rounded-3xl bg-background p-1 text-foreground", props.class)} {...rest} />)
}
interface CommandInputProps extends CommandinputProps {
  inputGroupClassName?: string
  wrapperClassName?: string
}
function CommandInput(props: CommandInputProps) {
  const rest = omit(props, "class", "inputGroupClassName", "wrapperClassName")
  return (
    <div data-slot="command-input-wrapper" class={cn("p-1 pb-0", props.wrapperClassName)}>
      <InputGroup class={cn("h-9", props.inputGroupClassName)}>
        <Commandinput data-slot="command-input" class={cn("w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50", props.class)} {...rest} />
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
  return (<CommandListPrimitive ref={[scrollRef, props.ref]} data-slot="command-list" class={cn("max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none", props.class)} {...rest} />)
}
function CommandEmpty(props: ComponentProps<typeof CommandEmptyPrimitive>) {
  const rest = omit(props, "class")
  return (<CommandEmptyPrimitive data-slot="command-empty" class={cn("py-6 text-center text-sm", props.class)} {...rest} />)
}
function CommandGroup(props: ComponentProps<typeof CommandGroupPrimitive>) {
  const rest = omit(props, "class")
  return (<CommandGroupPrimitive data-slot="command-group" class={cn("overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-2 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground", props.class)} {...rest} />)
}
function CommandItem(props: ComponentProps<typeof CommandItemPrimitive>) {
  const rest = omit(props, "class", "children")
  return (
    <CommandItemPrimitive data-slot="command-item" class={cn("relative flex cursor-default items-center gap-2 rounded-lg px-3 py-2 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-2xl data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-muted data-[selected=true]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[selected=true]:*:[svg]:text-foreground", props.class)} {...rest}>
      {props.children}
    </CommandItemPrimitive>
  )
}
export { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList }
