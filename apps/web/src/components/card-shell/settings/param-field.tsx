import type { FeedParamSchema } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectTrigger } from "@newsnext/ui/components/select"
import { Switch } from "@newsnext/ui/components/switch"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { EditableInput, Info, inlineFieldClass, NumberInput, SelectLikeValue, Text } from "./fields"

export function ParamField(props: {
  param: FeedParamSchema
  value: unknown
  editable: boolean
  onChange: (value: unknown) => void
}) {
  const i18n = useI18n()
  const value = createMemo(() => props.value ?? props.param.default)
  const options = createMemo(() => "values" in props.param ? props.param.values : [])
  const selected = createMemo(() => options().find(option => option.value === String(value())))
  const selectedValues = createMemo<string[]>(() => Array.isArray(value()) ? (value() as unknown[]).map(String) : [])
  const selectedLabels = createMemo(() => options().flatMap(option => selectedValues().includes(option.value) ? [option.label] : []))
  return (
    <Info label={props.param.title}>
      {props.param.type === "switch"
        ? (
            <div class={cn("flex w-full items-center gap-3 pl-2 group-data-compact/settings:justify-start", props.editable ? "justify-start pr-2" : "justify-end")}>
              <span class="text-xs text-muted-foreground">{i18n.t(value() ? "on" : "off")}</span>
              <Switch aria-label={props.param.title} checked={Boolean(value())} disabled={!props.editable} onCheckedChange={checked => props.onChange(checked)} size="sm" class="data-disabled:opacity-100" />
            </div>
          )
        : props.param.type === "select"
          ? props.editable
            ? (
                <Select alignItemWithTrigger={false} variant="inline" value={String(value())} onValueChange={next => props.onChange(next)} options={options().map(option => ({ value: option.value, label: option.label }))}>
                  <SelectTrigger class={inlineFieldClass} aria-label={props.param.title} onClick={event => event.stopPropagation()}><span class="flex-1 truncate text-left text-sm">{selected()?.label ?? String(value())}</span></SelectTrigger>
                  <SelectContent align="end" />
                </Select>
              )
            : <SelectLikeValue><span class="truncate text-sm">{selected()?.label ?? String(value())}</span></SelectLikeValue>
          : props.param.type === "multiselect"
            ? props.editable
              ? (
                  <div role="group" aria-label={props.param.title} class="flex flex-wrap justify-end gap-1 group-data-compact/settings:justify-start group-data-compact/settings:pl-2">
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
            : props.param.type === "number" ? <NumberInput label={props.param.title} num={Number(value() ?? props.param.default)} editable={props.editable} min={props.param.min} max={props.param.max} onChange={next => props.onChange(next)} /> : <EditableInput label={props.param.title} text={String(value() ?? "")} editable={props.editable} onChange={next => props.onChange(next)} />}
    </Info>
  )
}
