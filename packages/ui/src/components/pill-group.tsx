import { cn } from "@newsnext/ui/lib/utils"
import { useLayoutEffect, useRef } from "react"

interface PillGroupItemClassNameOptions {
  active?: boolean
  className?: string
}

export function PillGroup({
  children,
  className,
  indicator = true,
  ...props
}: React.ComponentProps<"div"> & { indicator?: boolean }): React.JSX.Element {
  return (
    <div
      data-slot="pill-group"
      className={cn("island-pill relative isolate flex w-fit items-center gap-1 p-1 text-xs leading-[18px] text-inherit", className)}
      {...props}
    >
      {indicator && <PillGroupIndicator />}
      {children}
    </div>
  )
}

export function pillGroupItemClassName({
  active,
  className,
}: PillGroupItemClassNameOptions = {}): string {
  return cn(
    "relative z-10 inline-flex min-w-0 cursor-default items-center justify-center rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-theme-400 disabled:pointer-events-none disabled:opacity-50",
    active === true && "text-primary-foreground",
    active === false && "text-muted-foreground hover:text-foreground",
    active === undefined && "text-muted-foreground hover:text-foreground data-checked:text-primary-foreground",
    className,
  )
}

export function PillGroupIndicator({
  orientation = "horizontal",
}: { orientation?: "horizontal" | "vertical" } = {}): React.JSX.Element {
  const indicatorRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const indicator = indicatorRef.current
    const container = indicator?.parentElement
    if (!indicator || !container) return

    const update = (): void => {
      const activeItem = container.querySelector<HTMLElement>("[aria-current=page], [data-checked], [data-active]")
      if (!activeItem) return
      if (orientation === "vertical") {
        indicator.style.height = `${activeItem.offsetHeight}px`
        indicator.style.transform = `translateY(${activeItem.offsetTop}px)`
      } else {
        indicator.style.width = `${activeItem.offsetWidth}px`
        indicator.style.transform = `translateX(${activeItem.offsetLeft}px)`
      }
      if (!indicator.hasAttribute("data-ready")) {
        void indicator.offsetWidth
        indicator.dataset.ready = ""
      }
    }

    update()
    const mutationObserver = new MutationObserver(update)
    mutationObserver.observe(container, {
      attributeFilter: ["aria-current", "data-checked", "data-active"],
      attributes: true,
      childList: true,
      subtree: true,
    })
    const resizeObserver = new ResizeObserver(update)
    resizeObserver.observe(container)

    return () => {
      mutationObserver.disconnect()
      resizeObserver.disconnect()
    }
  }, [orientation])

  return (
    <span
      ref={indicatorRef}
      aria-hidden
      data-slot="pill-group-indicator"
      className={cn(
        // The parent must isolate this negative layer so Safari composites it below labels.
        "pointer-events-none absolute -z-10 rounded-full bg-primary shadow-md data-[ready]:duration-300 data-[ready]:ease-out motion-reduce:transition-none",
        orientation === "vertical"
          ? "inset-x-1 top-0 data-[ready]:transition-[transform,height]"
          : "inset-y-1 left-0 data-[ready]:transition-[transform,width]",
      )}
    />
  )
}
