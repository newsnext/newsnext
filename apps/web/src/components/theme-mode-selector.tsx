import type { JSX } from "@solidjs/web"
import type { ThemeMode } from "@/lib/utils/swith-theme"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { PhMonitor, PhMoon, PhSun } from "./icons/ph"

const THEME_MODE_OPTIONS = [
  { Icon: PhMoon, labelKey: "dark", value: "dark" },
  { Icon: PhSun, labelKey: "light", value: "light" },
  { Icon: PhMonitor, labelKey: "system", value: "system" },
] as const
interface ThemeModeSelectorProps {
  class?: string
  size?: "default" | "sm"
  value: ThemeMode
  onValueChange: (value: ThemeMode) => void
}
export function ThemeModeSelector(props: ThemeModeSelectorProps): JSX.Element {
  const i18n = useI18n()
  const itemClassName = createMemo(() => (props.size ?? "default") === "sm" ? "size-7 p-1.5" : "size-8 p-2")
  return (
    <RadioGroup aria-label={i18n.t("themeMode")} class={cn((props.size ?? "default") === "sm" && "h-8 p-0.5", props.class)} value={props.value} onValueChange={props.onValueChange} variant="segmented">
      {THEME_MODE_OPTIONS.map(option => (
        <RadioGroupItem aria-label={i18n.t(option.labelKey)} class={itemClassName()} title={i18n.t(option.labelKey)} value={option.value}>
          <option.Icon aria-hidden="true" class="size-4" />
        </RadioGroupItem>
      ))}
    </RadioGroup>
  )
}
