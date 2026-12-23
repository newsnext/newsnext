import { expect, it } from "bun:test"
import { squirclePath } from "./squircle-path"

it("matches Blink’s squircle on both halves of all four corners", () => {
  // Sample the emitted commands, including rounding, rotations and relative handles.
  const curves = squirclePath("1px")
    .replaceAll(/calc\(1px \* ([-\d.]+)\)/g, "$1")
    .split(", ").filter(command => command.startsWith("curve by"))
  expect(curves).toHaveLength(8)
  const axes = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const
  // Blink reference samples at t = 0, 1/4, 1/2, 3/4 and 1 on the first half.
  // Four samples determine a cubic. Also check the shared midpoint explicitly.
  const half = [
    [0, 0],
    [0.294463681, 0.002286303],
    [0.525271624, 0.019355439],
    [0.703667862, 0.066522748],
    [0.840896428, 0.159103572],
  ] as const
  const samples = [...half, ...half.toReversed().slice(1).map(([x, y]) => [1 - y, 1 - x] as const)]
  for (const [index, start] of axes.entries()) {
    let x: number = start[0]
    let y: number = start[1]
    for (const [segment, command] of curves.slice(index * 2, index * 2 + 2).entries()) {
      const coordinates = command.match(/-?[\d.]+/g)!.map(Number)
      expect(coordinates).toHaveLength(6)
      const [dx, dy, ax, ay, bx, by] = coordinates as [number, number, number, number, number, number]
      for (let i = 0; i <= 4; i++) {
        const t = i / 4
        const s = 1 - t
        const u = x + 3 * s * s * t * ax + 3 * s * t * t * bx + t ** 3 * dx
        const v = y + 3 * s * s * t * ay + 3 * s * t * t * by + t ** 3 * dy
        // Rotate the emitted corner back to the top-right for comparison.
        const [expectedX, expectedY] = samples[segment * 4 + i]!
        expect(v * start[0] - u * start[1]).toBeCloseTo(expectedX, 7)
        expect(1 - (u * start[0] + v * start[1])).toBeCloseTo(expectedY, 7)
      }
      x += dx
      y += dy
    }
  }
})
