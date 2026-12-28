import type { ComponentProps } from "@solidjs/web"
import type { BoardItemTarget } from "@/lib/board/board-item"
import { Button } from "@newsnext/ui/components/button"
import { PhArrowClockwise, PhCheck, PhCopy } from "@newsnext/ui/components/icons"
import { createEffect, createSignal, createUniqueId, Show } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { copyText } from "@/lib/clipboard"

export interface CardRefreshProps {
  active: boolean
  refresh?: { isFetching: boolean, refetch: () => void }
  updatedAt?: number
  refreshError?: string
}

function FooterButton(props: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      shape="row"
      class="w-full min-w-0 cursor-pointer justify-between gap-2 px-2 text-xs leading-5 font-normal text-muted-foreground transition-colors enabled:hover:bg-foreground/5 enabled:hover:text-foreground focus-visible:text-foreground motion-safe:enabled:active:not-aria-[haspopup]:scale-100"
      {...props}
    />
  )
}

export function CardBackFooter(props: CardRefreshProps & { definitionId: string, target: BoardItemTarget }) {
  const i18n = useI18n()
  const timeId = createUniqueId()
  const updated = () => (
    <Show when={props.updatedAt !== undefined && new Date(props.updatedAt)} keyed fallback={i18n.t("refresh")}>
      {date => (
        <time id={timeId} datetime={date.toISOString()} class="min-w-0 truncate text-left tabular-nums">
          {date.toLocaleString(i18n.locale, { dateStyle: "short", timeStyle: "medium" })}
        </time>
      )}
    </Show>
  )
  return (
    <>
      {props.refreshError && <p role="alert" class="mb-2 curve-row clip-squircle bg-destructive/10 p-2 text-xs leading-5 wrap-anywhere">{props.refreshError}</p>}
      {props.refresh
        ? (
            <FooterButton
              aria-label={i18n.t("refresh")}
              aria-describedby={props.updatedAt !== undefined ? timeId : undefined}
              title={i18n.t("refresh")}
              aria-busy={props.refresh.isFetching ? "true" : "false"}
              disabled={!props.active || props.refresh.isFetching}
              onClick={() => void props.refresh?.refetch()}
            >
              {updated()}
              <PhArrowClockwise class={props.active && props.refresh.isFetching ? "motion-safe:animate-spin" : undefined} />
            </FooterButton>
          )
        : props.updatedAt !== undefined && <div class="px-2 py-1 text-xs text-muted-foreground">{updated()}</div>}
      <CardId target={props.target} definitionId={props.definitionId} />
    </>
  )
}

function CardId(props: { definitionId: string, target: BoardItemTarget }) {
  const id = () => `${props.definitionId}::${props.target.id}`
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
      await copyText(id())
      setResult("cardIdCopied")
    } catch {
      setResult("copyCardIdFailed")
    }
  }
  return (
    <FooterButton title={id()} aria-label={`${i18n.t(props.target.kind === "widget" ? "copyWidgetId" : "copyCardId")} ${id()}`} onClick={copy}>
      <code class="min-w-0 overflow-x-auto text-left whitespace-nowrap tabular-nums">{id()}</code>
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
                <PhCopy class="size-4" />
              )}
      </span>
    </FooterButton>
  )
}
