import type { SquircleFallback, SquircleRendering, SquircleStyle } from "@newsnext/ui/hooks/use-squircle"
import type { CSSProperties, ReactNode, Ref } from "react"
import { useClickAway } from "@newsnext/ui/hooks/use-click-away"
import { useSquircle } from "@newsnext/ui/hooks/use-squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { AnimatePresence, m } from "motion/react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import "./dynamic-island.css"

const getVal = (val: number | string): string => {
  return typeof val === "number" ? `${val}px` : val
}

export interface DynamicIslandProps {
  className?: string
  top?: number | string
  expanded?: boolean
  blockOutsideInteraction?: boolean

  smallClassName?: string
  smallWidth?: number | string
  smallHeight?: number | string

  largeClassName?: string
  largeWidth?: number | string
  largeHeight?: number | string
  largeRadius?: number | string
  fallback?: SquircleFallback
  cornerRendering?: SquircleRendering

  wrapperClassName?: string
  surfaceRef?: Ref<HTMLDivElement>
  initialAnimation?: boolean

  onChange?: (isSmall: boolean) => void
  outerDecoration?: (isSmall: boolean) => ReactNode
  children?: (isSmall: boolean, helpers: { close: () => void }) => ReactNode
}

function DynamicIsland({
  className,
  top = 10,
  expanded,
  blockOutsideInteraction = true,

  smallClassName,
  smallWidth = 96,
  smallHeight = 30,

  largeClassName,
  largeWidth = 400,
  largeHeight = 180,
  largeRadius = 32,
  fallback,
  cornerRendering,

  wrapperClassName,
  surfaceRef,
  initialAnimation = false,

  onChange,
  outerDecoration,
  children,
}: DynamicIslandProps): React.JSX.Element {
  const [uncontrolledIsSmall, setUncontrolledIsSmall] = useState(true)
  const isControlled = expanded !== undefined
  const isSmall = isControlled ? !expanded : uncontrolledIsSmall
  const wrapperRef = useRef<HTMLDivElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const focusPanelRef = useRef(false)
  const restoreFocusRef = useRef(false)
  const canUseSquircle = typeof largeRadius === "number"
  const {
    borderRadius: squircleRadius,
    ...squircleTreatment
  } = useSquircle(
    canUseSquircle ? largeRadius : 0,
    { fallback, rendering: cornerRendering },
  )

  const onOpen = useCallback(() => {
    if (!isSmall) return
    navigator.vibrate?.(30)
    if (!isControlled) setUncontrolledIsSmall(false)
    onChange?.(false)
  }, [isControlled, isSmall, onChange])

  const onClose = useCallback(() => {
    if (isSmall) return
    if (blockOutsideInteraction && shellRef.current?.contains(document.activeElement)) {
      restoreFocusRef.current = true
    }
    focusPanelRef.current = false
    if (!isControlled) setUncontrolledIsSmall(true)
    onChange?.(true)
  }, [blockOutsideInteraction, isControlled, isSmall, onChange])

  const shapeTransition = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.82 }
  const collapsedRadius = typeof smallHeight === "number"
    ? smallHeight / 2
    : `calc(${smallHeight} / 2)`
  const expandedRadius = canUseSquircle
    ? squircleRadius
    : getVal(largeRadius)
  const activeSquircleStyle: SquircleStyle | undefined = !isSmall && canUseSquircle
    ? {
        clipPath: squircleTreatment.clipPath,
        cornerShape: squircleTreatment.cornerShape,
      }
    : undefined
  const shellStyle: SquircleStyle = {
    cornerShape: activeSquircleStyle?.cornerShape,
  }

  useEffect(() => {
    window.addEventListener("scroll", onClose, true)
    return () => {
      window.removeEventListener("scroll", onClose, true)
    }
  }, [onClose])

  useLayoutEffect(() => {
    if (isSmall) {
      const restoreFocus = restoreFocusRef.current
      restoreFocusRef.current = false
      focusPanelRef.current = false
      if (restoreFocus && (document.activeElement === document.body || shellRef.current?.contains(document.activeElement))) {
        shellRef.current?.focus({ preventScroll: true })
      }
      return
    }
    if (!blockOutsideInteraction) return

    if (focusPanelRef.current) {
      const initialFocus = panelRef.current?.querySelector<HTMLElement>("[role=\"radio\"][aria-checked=\"true\"]")
        ?? panelRef.current?.querySelector<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])",
        )
      focusPanelRef.current = false
      initialFocus?.focus({ preventScroll: true })
    }

    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      restoreFocusRef.current = true
      onClose()
    }
    window.addEventListener("keydown", handleEscape)
    return () => window.removeEventListener("keydown", handleEscape)
  }, [blockOutsideInteraction, isSmall, onClose])

  useClickAway(onClose, wrapperRef, "pointerdown")

  return (
    <div
      ref={wrapperRef}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-(--top) z-9999",
        wrapperClassName,
      )}
      style={
        {
          "--top": getVal(top),
        } as CSSProperties
      }
    >
      {!isSmall && blockOutsideInteraction && (
        <div className="pointer-events-auto fixed inset-0" onClick={onClose} />
      )}

      <div className="pointer-events-auto absolute left-1/2 top-0 -translate-x-1/2">
        <m.div
          ref={shellRef}
          data-state={isSmall ? "small" : "large"}
          role={isSmall ? "button" : undefined}
          tabIndex={isSmall ? 0 : undefined}
          aria-expanded={isSmall ? false : undefined}
          initial={initialAnimation
            ? { opacity: 0, transform: "scale(0.88)" }
            : false}
          animate={{
            width: getVal(isSmall ? smallWidth : largeWidth),
            height: getVal(isSmall ? smallHeight : largeHeight),
            borderRadius: isSmall ? collapsedRadius : expandedRadius,
            opacity: 1,
            transform: "scale(1)",
          }}
          transition={shapeTransition}
          style={shellStyle}
          whileTap={isSmall ? { transform: "scale(0.975)" } : undefined}
          className={cn(
            "dynamic-island-shell relative transform-gpu",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          )}
          onClick={isSmall ? onOpen : onClose}
          onKeyDown={(event) => {
            if (!isSmall || (event.key !== "Enter" && event.key !== " ") || event.repeat
              || event.nativeEvent.isComposing || event.keyCode === 229
              || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return
            }
            event.preventDefault()
            event.stopPropagation()
            focusPanelRef.current = true
            restoreFocusRef.current = true
            onOpen()
          }}
        >
          {outerDecoration?.(isSmall)}
          <div
            ref={surfaceRef}
            data-state={isSmall ? "small" : "large"}
            style={activeSquircleStyle}
            className={cn(
              "dynamic-island-surface absolute inset-0 overflow-hidden rounded-[inherit] text-foreground",
              className,
              isSmall
                ? ["select-none", smallClassName]
                : largeClassName,
            )}
          >
            <AnimatePresence initial={false} mode="popLayout">
              <m.div
                ref={isSmall ? undefined : panelRef}
                key={isSmall ? "small" : "large"}
                initial={{ opacity: 0, transform: "scale(0.92)", filter: "blur(5px)" }}
                animate={{ opacity: 1, transform: "scale(1)", filter: "blur(0px)" }}
                exit={{ opacity: 0, transform: "scale(0.96)", filter: "blur(3px)" }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="absolute inset-0 z-1"
              >
                {children?.(isSmall, { close: onClose })}
              </m.div>
            </AnimatePresence>
          </div>
        </m.div>
      </div>
    </div>
  )
}

export { DynamicIsland }
