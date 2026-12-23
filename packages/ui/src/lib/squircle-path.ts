// Blink's ApproximateSuperellipseHalfCornerAsBezierCurve at curvature 4
// (CSS squircle), normalized from the top edge in CSS coordinates.
// https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/platform/geometry/path_builder.cc#L31-L57
// Keep the second handle just outside the edge. Clamping it changes the curve.
const edgeHandle = 0.44005275
const shoulderX = 0.68037277
const shoulderY = -0.00142002
const diagonal = 0.84089643
const inset = 1 - diagonal

export function squirclePath(extent: string): string {
  const length = (factor: number) => factor === 0 ? "0" : `calc(${extent} * ${factor.toFixed(8)})`
  const corner = (dx: number, dy: number) => {
    const point = (x: number, y: number) => `${length(dx * x - dy * y)} ${length(dy * x + dx * y)}`
    // Reflect the handles across the diagonal, relative to the midpoint.
    return [
      `curve by ${point(diagonal, inset)} with ${point(edgeHandle, 0)} from start / ${point(shoulderX, shoulderY)} from start`,
      `curve by ${point(inset, diagonal)} with ${point(inset - shoulderY, diagonal - shoulderX)} from start / ${point(inset, diagonal - edgeHandle)} from start`,
    ]
  }
  const far = `calc(100% - ${extent})`
  return [
    `shape(from ${far} 0`,
    ...corner(1, 0),
    `line to 100% ${far}`,
    ...corner(0, 1),
    `line to ${extent} 100%`,
    ...corner(-1, 0),
    `line to 0 ${extent}`,
    ...corner(0, -1),
    "close)",
  ].join(", ")
}
