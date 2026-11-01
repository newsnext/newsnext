import type { ComponentProps, JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, omit } from "solid-js"
import { PhCheckCircle } from "@/components/icons/ph"
import { useI18n } from "@/hooks/use-i18n"

interface BaseConfirmDestructiveButtonProps extends Omit<ComponentProps<typeof Button>, "children" | "onBlur" | "onClick" | "variant"> {
  confirmLabel: JSX.Element
  label: JSX.Element
  onArm?: () => void
  onConfirm: () => Promise<void> | void
  pending?: boolean
  pendingLabel?: JSX.Element
}
interface TextConfirmDestructiveButtonProps extends BaseConfirmDestructiveButtonProps {
  appearance?: "text"
  icon?: never
  resetAfterMs?: never
}
interface ExpandingIconConfirmDestructiveButtonProps extends BaseConfirmDestructiveButtonProps {
  appearance: "icon-expand"
  icon: JSX.Element
  label: string
  resetAfterMs?: number
}
type ConfirmDestructiveButtonProps = ExpandingIconConfirmDestructiveButtonProps | TextConfirmDestructiveButtonProps
export function ConfirmDestructiveButton(props: ConfirmDestructiveButtonProps): JSX.Element {
  const rest = omit(props, "appearance", "class", "confirmLabel", "icon", "label", "onArm", "onConfirm", "pending", "pendingLabel", "resetAfterMs")
  const i18n = useI18n()
  const [isArmed, setIsArmed] = createSignal(false)
  const isExpandingIcon = createMemo(() => (props.appearance ?? "text") === "icon-expand")
  const currentLabel = createMemo(() => (props.pending ?? false) && isArmed()
    ? props.pendingLabel ?? props.confirmLabel
    : isArmed() ? props.confirmLabel : props.label)
  const accessibleLabel = createMemo<string | undefined>(() => isExpandingIcon()
    ? (props.pending ?? false) && isArmed()
        ? typeof currentLabel() === "string" ? currentLabel() as string : undefined
        : isArmed()
          ? typeof props.label === "string" ? i18n.t("confirmAction", { label: props.label }) : undefined
          : typeof props.label === "string" ? props.label : undefined
    : undefined)
  createEffect(() => [isArmed(), props.pending, props.resetAfterMs] as const, ([currentIsArmed, currentPending, currentResetAfterMs]) => {
    if (!currentIsArmed || (currentPending ?? false) || currentResetAfterMs === undefined)
      return
    const timeoutId = window.setTimeout(setIsArmed, currentResetAfterMs, false)
    return () => window.clearTimeout(timeoutId)
  })
  return (
    <Button
      {...rest}
      variant={isArmed() || !isExpandingIcon() ? "outline" : "transparent"}
      // Idle stays neutral: red is the default board theme, so resting red reads as emphasis, not danger.
      class={cn("transition-[opacity,color,background-color,border-color] duration-300 ease-out motion-reduce:transition-none", props.class, isArmed() && "border-destructive/40 bg-destructive/10 text-destructive enabled:hover:border-destructive/50 enabled:hover:bg-destructive/20 enabled:hover:text-destructive focus-visible:border-destructive/50 focus-visible:ring-destructive/20 dark:border-destructive/50 dark:bg-destructive/20 dark:enabled:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40")}
      data-confirmation={isArmed() ? "armed" : "idle"}
      disabled={rest.disabled || (props.pending ?? false)}
      aria-label={rest["aria-label"] ?? accessibleLabel()}
      title={rest.title ?? accessibleLabel()}
      onBlur={() => {
        if (!(props.pending ?? false))
          setIsArmed(false)
      }}
      onClick={() => {
        if (!isArmed()) {
          props.onArm?.()
          setIsArmed(true)
          return
        }
        void props.onConfirm()
      }}
    >
      {isArmed() ? <PhCheckCircle /> : isExpandingIcon() ? props.icon : null}
      {isExpandingIcon()
        ? (
            <>
              <span aria-hidden="true" class={cn("overflow-hidden transition-[max-width,opacity] duration-150 ease-out motion-reduce:transition-none", isArmed() ? "max-w-12 opacity-100" : "max-w-0 opacity-0")}>
                {currentLabel()}
              </span>
              <span class="sr-only" aria-live="polite">{accessibleLabel()}</span>
            </>
          )
        : <span aria-live="polite">{currentLabel()}</span>}
    </Button>
  )
}
