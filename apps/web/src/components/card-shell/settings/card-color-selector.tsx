import type { Color } from "@newsnext/shared/theme"
import type { JSX } from "@solidjs/web"
import { COLORS } from "@newsnext/shared/theme"
import { Select, SelectContent, SelectTrigger } from "@newsnext/ui/components/select"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { inlineFieldClass, SelectLikeValue } from "./fields"

interface CardColorSelectorProps {
  value: Color
  editable: boolean
  onValueChange: (color: Color) => void
}
function ColorSwatch(props: {
  color: Color
  class?: string
}): JSX.Element {
  return (<span aria-hidden="true" class={cn("size-3 shrink-0 rounded-full", props.class)} style={{ "background-color": `var(--color-${props.color}-500)` }} />)
}
function ColorOption(props: { color: Color, selected: boolean }): JSX.Element {
  return (
    <>
      <ColorSwatch color={props.color} class={cn("size-4", props.selected && "ring-2 ring-foreground/60 ring-offset-2 ring-offset-background")} />
      <span class="sr-only">{props.color}</span>
    </>
  )
}
export function CardColorSelector(props: CardColorSelectorProps): JSX.Element {
  const i18n = useI18n()
  const options = createMemo(() => COLORS.map(color => ({ value: color, title: color, showIndicator: false, class: "size-7 min-h-7 rounded-full p-0 focus:bg-transparent data-highlighted:bg-foreground/10 data-highlighted:focus:bg-foreground/10 [&>[data-slot=select-item-text]]:items-center [&>[data-slot=select-item-text]]:justify-center", label: <ColorOption color={color} selected={props.value === color} /> })))
  return (
    <>
      {!props.editable
        ? (
            <SelectLikeValue>
              <span title={props.value} class="flex items-center">
                <ColorSwatch color={props.value} />
                <span class="sr-only">{props.value}</span>
              </span>
            </SelectLikeValue>
          )
        : (
            <Select<Color>
              alignItemWithTrigger={false}
              variant="inline"
              value={props.value}
              onValueChange={(color) => {
                if (color !== null)
                  props.onValueChange(color)
              }}
              options={options()}
            >
              <SelectTrigger class={inlineFieldClass} aria-label={`${i18n.t("themeColor")}: ${props.value}`} title={props.value} onClick={event => event.stopPropagation()}>
                <ColorSwatch color={props.value} />
              </SelectTrigger>
              <SelectContent align="end" class="w-52" listClass="grid grid-cols-6 place-items-center gap-1 p-1" onClick={event => event.stopPropagation()} />
            </Select>
          )}
    </>
  )
}
