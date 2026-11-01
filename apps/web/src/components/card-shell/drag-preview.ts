import { COLORS } from "@newsnext/shared/constants"

export function canDragCardHeader(target: Element | null): boolean {
  return !target?.closest("[data-card-drag-excluded], button, a, input, select, textarea")
}
export function generateCardDragPreview(options: {
  container: HTMLElement
  element: HTMLElement
}): (() => void) | undefined {
  const header = Array.from(options.element.querySelectorAll<HTMLElement>("[data-card-header]"))
    .find(candidate => !candidate.closest("[inert]"))
  const surface = options.element.querySelector<HTMLElement>("[data-card-surface]")
  if (!header || !surface)
    return
  const backgroundColor = getComputedStyle(options.element).getPropertyValue("--color-background").trim()
    || getComputedStyle(document.body).backgroundColor
  const previewWidth = options.element.getBoundingClientRect().width
  options.container.style.width = `${previewWidth}px`
  const layer = document.createElement("div")
  layer.className = "relative rounded-3xl shadow-md"
  layer.style.padding = "0.625rem"
  const surfaceColor = getComputedStyle(surface).backgroundColor
  layer.style.background = `linear-gradient(${surfaceColor}, ${surfaceColor}), ${backgroundColor}`
  for (let node: HTMLElement | null = header; node && options.element.contains(node); node = node.parentElement) {
    const color = COLORS.find(name => node.classList.contains(name))
    if (color) {
      layer.classList.add(color)
      break
    }
  }
  const preview = header.cloneNode(true) as HTMLElement
  preview.style.marginBottom = "0"
  layer.append(preview)
  options.container.append(layer)
  return () => layer.remove()
}
