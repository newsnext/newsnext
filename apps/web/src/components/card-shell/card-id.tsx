import { Button } from "@newsnext/ui/components/button"
import { createEffect, createSignal } from "solid-js"
import { PhCheck } from "@/components/icons/ph"
import { useI18n } from "@/hooks/use-i18n"
import { copyText } from "@/lib/clipboard"

export function formatCardId(definitionId: string, cardId: string) {
  return cardId.startsWith(`${definitionId}::`) ? cardId : `${definitionId}::${cardId}`
}

export function CardId(props: { id: string, widget?: boolean }) {
  const i18n = useI18n()
  const [result, setResult] = createSignal<"cardIdCopied" | "copyCardIdFailed">()
  createEffect(result, (value) => {
    if (!value)
      return
    const timer = window.setTimeout(() => setResult(undefined), 2000)
    return () => window.clearTimeout(timer)
  })
  const copy = async () => {
    setResult(undefined)
    try {
      await copyText(props.id)
      setResult("cardIdCopied")
    } catch {
      setResult("copyCardIdFailed")
    }
  }
  return (
    <Button type="button" variant="ghost" size="xs" title={props.id} aria-label={`${i18n.t(props.widget ? "copyWidgetId" : "copyCardId")} ${props.id}`} class="-mx-2 h-8 w-[calc(100%+1rem)] min-w-0 cursor-pointer justify-between gap-2 rounded-lg px-2 text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:text-foreground motion-safe:enabled:active:not-aria-[haspopup]:scale-100" onClick={copy}>
      <code class="min-w-0 overflow-x-auto text-left text-xs leading-5 font-normal whitespace-nowrap tabular-nums">{props.id}</code>
      <span role="status" class="flex h-4 shrink-0 items-center">
        {result() === "copyCardIdFailed"
          ? <span class="text-destructive">{i18n.t("copyCardIdFailed")}</span>
          : result() === "cardIdCopied"
            ? (
                <>
                  <PhCheck class="size-4 text-foreground" />
                  <span class="sr-only">{i18n.t("cardIdCopied")}</span>
                </>
              )
            : (
                <svg aria-hidden="true" class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                  <rect x="8" y="8" width="13" height="13" rx="3" />
                  <path d="M16 8V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h2" />
                </svg>
              )}
      </span>
    </Button>
  )
}
