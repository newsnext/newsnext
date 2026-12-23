import type { ComponentProps } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"

export function BoardNavItem(props: ComponentProps<typeof Button> & {
  active: boolean
  editable?: boolean
  labelClass?: string
  name: string
}) {
  const rest = omit(props, "active", "editable", "labelClass", "name", "class", "children")
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onPointerEnter={event => event.currentTarget.toggleAttribute("data-editable", props.editable ?? false)}
      onPointerLeave={event => event.currentTarget.removeAttribute("data-editable")}
      class={cn(pillGroupItemClassName({ active: props.active }), "group/board-tab h-(--control-compact) shrink-0 focus-visible:ring-[3px] focus-visible:ring-ring/50", props.class)}
      {...rest}
    >
      <span class={cn("relative z-10 block max-w-8 truncate sm:max-w-16", props.labelClass)} title={props.name}>
        {props.name}
      </span>
      {props.editable && (
        <span aria-hidden="true" class="absolute bottom-1 left-1/2 z-10 flex -translate-x-1/2 gap-1 opacity-0 group-data-[editable]/board-tab:opacity-80">
          <span class="size-[3px] rounded-full bg-current" />
          <span class="size-[3px] rounded-full bg-current" />
          <span class="size-[3px] rounded-full bg-current" />
        </span>
      )}
    </Button>
  )
}
