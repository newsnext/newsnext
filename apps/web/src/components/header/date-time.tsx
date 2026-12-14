import { cn } from "@newsnext/ui/lib/utils"
import { useI18n } from "@/hooks/use-i18n"
import { useMinuteDate } from "@/hooks/use-relative-time"

export function DateTime(props: {
  class?: string
}) {
  const i18n = useI18n()
  const date = useMinuteDate()
  return (
    <div class={cn("island-pill px-4 flex items-center gap-3 select-none", props.class)}>
      <span class="text-lg font-bold tabular-nums text-accent-foreground/90 tracking-tight">
        {date().toLocaleTimeString(i18n.locale, {
          hour: "2-digit",
          hourCycle: "h23",
          minute: "2-digit",
        })}
      </span>
      <div class="flex-col-center text-[10px] font-semibold leading-tight text-accent-foreground/50 border-l border-accent-foreground/10 pl-3">
        <span>{date().toLocaleDateString(i18n.locale, { weekday: "short" })}</span>
        <span>{date().toLocaleDateString(i18n.locale, { day: "2-digit", month: "2-digit" })}</span>
      </div>
    </div>
  )
}
