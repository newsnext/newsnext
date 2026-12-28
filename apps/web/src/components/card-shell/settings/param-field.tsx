import type { FeedParamSchema } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectTrigger } from "@newsnext/ui/components/select"
import { Switch } from "@newsnext/ui/components/switch"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { EditableInput, Info, SelectLikeValue, Text } from "./fields"

export function ParamField(props: {
  param: FeedParamSchema
  value: unknown
  editable: boolean
  onChange: (value: unknown) => void
}) {
  const i18n = useI18n()
  const value = createMemo(() => props.value ?? props.param.default)
  const options = createMemo(() => "values" in props.param ? props.param.values : [])
  const selectedLabel = createMemo(() => options().find(option => option.value === String(value()))?.label ?? String(value()))
  const selectedValues = createMemo<string[]>(() => {
    const items = value()
    return Array.isArray(items) ? items.map(String) : []
  })
  const selectedLabels = createMemo(() => options().flatMap(option => selectedValues().includes(option.value) ? [option.label] : []))
  return (
    <Info label={props.param.title} description={props.param.description}>
      {props.param.type === "switch"
        ? (
            <div class={cn("flex w-full items-center gap-3 pl-2 justify-start", props.editable && "pr-2")}>
              <span class="text-xs text-muted-foreground">{i18n.t(value() ? "on" : "off")}</span>
              <Switch aria-label={props.param.title} checked={Boolean(value())} disabled={!props.editable} onCheckedChange={props.onChange} size="sm" class="data-disabled:opacity-100" />
            </div>
          )
        : props.param.type === "select"
          ? props.editable
            ? (
                <Select alignItemWithTrigger={false} variant="inline" value={String(value())} onValueChange={props.onChange} options={options()}>
                  <SelectTrigger aria-label={props.param.title} onClick={event => event.stopPropagation()}><span class="flex-1 truncate text-left text-sm">{selectedLabel()}</span></SelectTrigger>
                  <SelectContent align="end" />
                </Select>
              )
            : <SelectLikeValue><span class="truncate text-sm">{selectedLabel()}</span></SelectLikeValue>
          : props.param.type === "multiselect"
            ? props.editable
              ? (
                  <div role="group" aria-label={props.param.title} class="flex flex-wrap gap-1 pl-2">
                    <For each={options()}>
                      {option => (
                        <Button
                          type="button"
                          aria-pressed={selectedValues().includes(option.value) ? "true" : "false"}
                          size="xs"
                          variant={selectedValues().includes(option.value) ? "default" : "secondary"}
                          tone="theme"
                          class="h-6"
                          onClick={(event) => {
                            event.stopPropagation()
                            props.onChange(selectedValues().includes(option.value) ? selectedValues().filter(item => item !== option.value) : [...selectedValues(), option.value])
                          }}
                        >
                          {option.label}
                        </Button>
                      )}
                    </For>
                  </div>
                )
              : <Text text={selectedLabels().length ? selectedLabels().join(", ") : i18n.t("none")} />
            : (
                <EditableInput
                  label={props.param.title}
                  text={String(value() ?? "")}
                  number={props.param.type === "number" ? props.param : undefined}
                  editable={props.editable}
                  onChange={props.onChange}
                />
              )}
    </Info>
  )
}
