import type { ParentProps } from "solid-js"
import { INSET_STEPS, SPACING } from "@newsnext/shared/theme"
import { Button } from "@newsnext/ui/components/button"
import { HoverCard, HoverCardButton, HoverCardContent } from "@newsnext/ui/components/hover-card"
import { PhInfo } from "@newsnext/ui/components/icons"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"

interface EditableInputProps {
  label: string
  text: string
  editable: boolean
  number?: { min?: number, max?: number }
  onChange: (value: string) => void
}

export function EditableInput(props: EditableInputProps) {
  const range = () => {
    const { min, max } = props.number ?? {}
    return min !== undefined && max !== undefined ? `${min} – ${max}` : undefined
  }
  return (
    <>
      {props.editable
        ? (
            <Input
              aria-label={props.label}
              variant="inline"
              type={props.number ? "number" : "text"}
              value={props.text}
              onValueChange={props.onChange}
              min={props.number?.min}
              max={props.number?.max}
              step={props.number ? "any" : undefined}
              placeholder={range()}
              onClick={event => event.stopPropagation()}
            />
          )
        : <Text text={props.text} />}
    </>
  )
}

export function EditableImage(props: EditableInputProps & { alt: string }) {
  return (
    <>
      {props.editable
        ? <EditableInput label={props.label} text={props.text} editable onChange={props.onChange} />
        : (
            <Button type="button" variant="ghost" size="icon" class="ml-2 size-5 shrink-0 overflow-hidden bg-background/40 p-0" title={props.text} onClick={() => window.open(props.text, "_blank")}>
              <ProxiedImage class="size-full object-cover" src={props.text} alt={props.alt} />
            </Button>
          )}
    </>
  )
}
export function Text(props: {
  text: string
}) {
  const isLink = createMemo(() => props.text.startsWith("https://") || props.text.startsWith("http://"))
  const cssClass = "flex h-(--control-inline) w-full items-center justify-start curve-row border border-transparent pl-2 font-normal leading-none select-text"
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
    <span class="flex h-(--control-inline) w-full items-center justify-start curve-row border border-transparent pl-2 leading-none">
      <span class="flex min-w-0 max-w-full items-center gap-2 text-left">
        {props.children}
      </span>
    </span>
  )
}
export function Info(props: ParentProps<{ label: string, description?: string }>) {
  const description = createMemo(() => props.description?.trim())
  return (
    <div class="mb-1 flex min-h-(--control-inline) w-full items-center gap-3 last:mb-0">
      <span class="flex w-1/4 min-w-[min(38%,6em)] shrink-0 items-center gap-2 text-sm leading-5 wrap-anywhere text-muted-foreground">
        {props.label}
        {description() && (
          <HoverCard>
            <HoverCardButton aria-label={description()} class="ml-auto -mr-3 grid size-6 shrink-0 place-items-center rounded-full text-foreground/50 hover:text-foreground/80">
              <PhInfo class="size-3.5" />
            </HoverCardButton>
            {/* Center the popup icon over the trigger: half the trigger + panel inset + half the icon. */}
            <HoverCardContent
              side="right"
              align="center"
              sideOffset={-(12 + INSET_STEPS.panel * SPACING + 7)}
              collisionPadding={8}
              class="w-max max-w-[min(18rem,calc(100dvw-1rem))] text-xs text-foreground/80 shadow-md ring-0"
              viewportClass="flex-row items-center p-(--inset-panel) group-data-[side=left]/hover-card:flex-row-reverse"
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
