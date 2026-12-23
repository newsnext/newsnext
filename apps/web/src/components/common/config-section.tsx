import type { JSX } from "@solidjs/web"
import { Card, CardContent } from "@newsnext/ui/components/card"
import { cn } from "@newsnext/ui/lib/utils"
import { dynamic } from "@solidjs/web"
import { children, createMemo } from "solid-js"

interface ConfigSectionBaseProps {
  children: JSX.Element
  title: JSX.Element
  class?: string
  description?: JSX.Element
  surface?: boolean
  surfaceClassName?: string
  titleAccessory?: JSX.Element
}
interface SectionProps extends ConfigSectionBaseProps {
  variant?: "section"
  for?: never
}
interface FieldProps extends ConfigSectionBaseProps {
  variant: "field"
  for: string
}
interface GroupProps extends ConfigSectionBaseProps {
  variant: "group"
  for?: never
}
type ConfigSectionProps = FieldProps | GroupProps | SectionProps
export function ConfigSection(props: ConfigSectionProps): JSX.Element {
  const content = children(() => props.children)
  const variant = createMemo(() => props.variant ?? "section")
  const Root = dynamic(() => variant() === "group" ? "fieldset" : variant() === "field" ? "div" : "section")
  return (
    <Root class={props.class}>
      <SettingsTitle for={variant() === "field" ? props.for : undefined} title={props.title} titleAccessory={props.titleAccessory} variant={variant()} />
      {props.description && (
        <p class="mt-1 px-(--inset-panel) text-xs leading-5 text-muted-foreground">
          {props.description}
        </p>
      )}
      <div class="mt-2">
        <ConfigSectionBody class={props.surfaceClassName} surface={props.surface}>
          {content()}
        </ConfigSectionBody>
      </div>
    </Root>
  )
}
function SettingsTitle(props: {
  title: JSX.Element
  for?: string
  titleAccessory?: JSX.Element
  variant: "field" | "group" | "section"
}): JSX.Element {
  const content = createMemo(() => (
    <span class="flex items-center justify-between gap-4">
      <span>{props.title}</span>
      {props.titleAccessory}
    </span>
  ))
  const cssClass = "block w-full px-(--inset-panel) text-sm font-semibold"
  const Title = dynamic(() => props.variant === "field" ? "label" : props.variant === "group" ? "legend" : "h3")
  return <Title for={props.variant === "field" ? props.for : undefined} class={cssClass}>{content()}</Title>
}
function ConfigSectionBody(props: {
  children: JSX.Element
  class?: string
  surface?: boolean
}): JSX.Element {
  const content = children(() => props.children)
  return (
    <>
      {!(props.surface ?? true)
        ? <>{content()}</>
        : (
            <Card variant="subtle">
              <CardContent class={cn("grid gap-2", props.class)}>
                {content()}
              </CardContent>
            </Card>
          )}
    </>
  )
}
