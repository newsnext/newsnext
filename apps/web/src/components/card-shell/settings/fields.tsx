import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"

export const inlineFieldClass = "group-data-compact/settings:rounded-md group-data-compact/settings:bg-foreground/5 group-data-compact/settings:focus-visible:bg-background/60"

export function EditableInput(props: {
  text: string
  label: string
  editable?: boolean
  onChange?: (value: string) => void
}) {
  return (
    <>
      {!(props.editable ?? false)
        ? <Text text={props.text} />
        : (
            <Input
              aria-label={props.label}
              variant="inline"
              class={inlineFieldClass}
              value={props.text}
              onInput={(e) => {
                props.onChange?.(e.target.value)
              }}
              onClick={e => e.stopPropagation()}
            />
          )}
    </>
  )
}
export function EditableImage(props: {
  src: string
  alt: string
  label: string
  rounded?: boolean
  editable?: boolean
  onChange?: (value: string) => void
}) {
  return (
    <>
      {props.editable ?? false
        ? <EditableInput text={props.src} label={props.label} editable onChange={props.onChange} />
        : (
            <>
              {!props.src
                ? <Text text="" />
                : (
                    <Button type="button" variant="ghost" size="icon" class={cn("size-6 [&_svg:not([class*='size-'])]:size-3", "ml-auto group-data-compact/settings:ml-2 size-5 shrink-0 overflow-hidden bg-background/40 p-0", props.rounded ?? false ? "rounded-full" : "rounded-md")} title={props.src} onClick={() => window.open(props.src, "_blank")}>
                      <ProxiedImage class="size-full object-cover" src={props.src} alt={props.alt} />
                    </Button>
                  )}
            </>
          )}
    </>
  )
}
interface NumberInputProps {
  label: string
  num?: number
  editable?: boolean
  max?: number
  min?: number
  onChange?: (value: number) => void
}
export function NumberInput(props: NumberInputProps) {
  const handleChange = (val: number) => {
    const newValue = Math.max(props.min ?? -Infinity, Math.min(props.max ?? Infinity, val))
    props.onChange?.(newValue)
  }
  return <>{!props.editable ? <Text text={(props.num ?? 0).toString()} /> : (<Input aria-label={props.label} type="number" variant="inline" class={inlineFieldClass} value={props.num ?? 0} onInput={e => handleChange(Number(e.target.value))} min={props.min ?? -Infinity} max={props.max ?? Infinity} onClick={e => e.stopPropagation()} />)}</>
}
export function Text(props: {
  text: string
}) {
  const isLink = createMemo(() => props.text.startsWith("https://") || props.text.startsWith("http://"))
  const cssClass = "flex h-6 w-full items-center justify-end group-data-compact/settings:justify-start rounded-3xl border border-transparent pl-2 font-normal leading-none select-text"
  const content = createMemo(() => <span class="block max-w-full truncate text-left">{props.text}</span>)
  return (
    <>
      {isLink()
        ? (
            <a href={props.text} target="_blank" rel="noreferrer" title={props.text} class={cn(cssClass, "hover:underline focus-visible:ring-2 focus-visible:ring-theme-400")}>
              {content()}
            </a>
          )
        : (
            <span class={cssClass} title={props.text}>
              {content()}
            </span>
          )}
    </>
  )
}
export function SelectLikeValue(props: ParentProps) {
  return (
    <span class="flex h-6 w-full items-center justify-end group-data-compact/settings:justify-start rounded-3xl border border-transparent pl-2 leading-none">
      <span class="flex min-w-0 max-w-full items-center gap-2 text-left">
        {props.children}
      </span>
    </span>
  )
}
export function Info(props: ParentProps<{
  icon?: JSX.Element
  label: string
  class?: string
}>) {
  return (
    <div class={cn("flex min-h-6 w-full items-center justify-between gap-3 mb-1 last:mb-0", props.class)}>
      <span class="flex gap-2 items-center shrink-0 text-muted-foreground group-data-compact/settings:w-1/4 group-data-compact/settings:wrap-anywhere">
        {props.icon}
        <span class="font-medium text-sm leading-none group-data-compact/settings:font-normal group-data-compact/settings:leading-5">{props.label}</span>
      </span>
      <div class="flex-1 min-w-0 flex justify-end max-w-40 group-data-compact/settings:max-w-none group-data-compact/settings:justify-start">
        {props.children}
      </div>
    </div>
  )
}
