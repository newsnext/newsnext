import type { ParentProps } from "solid-js"
import { Button } from "@newsnext/ui/components/button"
import { HoverCard, HoverCardButton, HoverCardContent } from "@newsnext/ui/components/hover-card"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { PhInfo } from "@/components/icons/ph"

export const inlineFieldClass = "rounded-md bg-foreground/5 focus-visible:bg-background/60"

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
              onValueChange={value => props.onChange?.(value)}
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
                    <Button type="button" variant="ghost" size="icon" class={cn("size-6 [&_svg:not([class*='size-'])]:size-3", "ml-2 size-5 shrink-0 overflow-hidden bg-background/40 p-0", props.rounded ?? false ? "rounded-full" : "rounded-md")} title={props.src} onClick={() => window.open(props.src, "_blank")}>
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
  return <>{!props.editable ? <Text text={(props.num ?? 0).toString()} /> : (<Input aria-label={props.label} type="number" variant="inline" class={inlineFieldClass} value={props.num ?? 0} onValueChange={value => handleChange(Number(value))} min={props.min ?? -Infinity} max={props.max ?? Infinity} onClick={e => e.stopPropagation()} />)}</>
}
export function Text(props: {
  text: string
}) {
  const isLink = createMemo(() => props.text.startsWith("https://") || props.text.startsWith("http://"))
  const cssClass = "flex h-6 w-full items-center justify-start rounded-3xl border border-transparent pl-2 font-normal leading-none select-text"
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
    <span class="flex h-6 w-full items-center justify-start rounded-3xl border border-transparent pl-2 leading-none">
      <span class="flex min-w-0 max-w-full items-center gap-2 text-left">
        {props.children}
      </span>
    </span>
  )
}
export function Info(props: ParentProps<{ label: string, description?: string }>) {
  const description = createMemo(() => props.description?.trim())
  return (
    <div class="mb-1 flex min-h-6 w-full items-center gap-3 last:mb-0">
      <span class="flex w-1/4 shrink-0 items-center gap-2 text-sm leading-5 wrap-anywhere text-muted-foreground">
        {props.label}
        {description() && (
          <HoverCard>
            <HoverCardButton aria-label={description()} class="ml-auto -mr-3 grid size-6 shrink-0 place-items-center rounded-full text-foreground/50 hover:text-foreground/80">
              <PhInfo class="size-3.5" />
            </HoverCardButton>
            {/* Center the popup icon over the trigger: 12px + 10px padding + 7px icon radius. */}
            <HoverCardContent
              side="right"
              align="center"
              sideOffset={-29}
              collisionPadding={8}
              class="w-max max-w-[min(18rem,calc(100dvw-1rem))] flex-row items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs text-foreground/80 shadow-md ring-0 data-[side=left]:flex-row-reverse"
            >
              <PhInfo class="size-3.5 shrink-0 text-foreground/50" />
              <span class="whitespace-pre-wrap wrap-anywhere">{description()}</span>
            </HoverCardContent>
          </HoverCard>
        )}
      </span>
      <div class="flex-1 min-w-0 flex justify-start">
        {props.children}
      </div>
    </div>
  )
}
