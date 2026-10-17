export interface Rectangle { x: number, y: number, width: number, height: number }
export interface WindowFrame { x?: number, y?: number, width: number, height: number }

function rectangle(value: unknown): value is Rectangle {
  if (!value || typeof value !== "object")
    return false
  const frame = value as Rectangle
  return [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite) && frame.width > 0 && frame.height > 0
}

export function restoreFrame(value: unknown, workAreas: Rectangle[]): WindowFrame {
  const areas = workAreas.filter(rectangle)
  if (!areas.length)
    return { width: 1280, height: 820 }
  const saved = rectangle(value) ? value : undefined
  const overlap = (area: Rectangle): number => saved
    ? Math.max(0, Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)) * Math.max(0, Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y))
    : 0
  const area = areas.reduce((best, candidate) => overlap(candidate) > overlap(best) ? candidate : best)
  const width = Math.round(Math.min(area.width, Math.max(720, saved?.width ?? 1280)))
  const height = Math.round(Math.min(area.height, Math.max(480, saved?.height ?? 820)))
  const visible = saved && overlap(area) > 0
  return {
    x: Math.round(visible ? Math.max(area.x, Math.min(saved.x, area.x + area.width - width)) : area.x + (area.width - width) / 2),
    y: Math.round(visible ? Math.max(area.y, Math.min(saved.y, area.y + area.height - height)) : area.y + (area.height - height) / 2),
    width,
    height,
  }
}

export function restoreZoom(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0.5 && value <= 2 ? value : 1
}
