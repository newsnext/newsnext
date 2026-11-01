import type { ComponentProps } from "@solidjs/web"
import { createMemo, createUniqueId, omit } from "solid-js"

// Geometry and seed mapping adapted from boring-avatars. See ../../LICENSE.boring-avatars.
function hashCode(name: string): number {
  let hash = 0
  for (let index = 0; index < name.length; index++)
    hash = ((hash << 5) - hash + name.charCodeAt(index)) | 0
  return Math.abs(hash)
}
const digit = (value: number, position: number) => Math.floor(value / 10 ** position % 10)
function unit(value: number, range: number, signDigit?: number): number {
  const result = value % range
  return signDigit && digit(value, signDigit) % 2 === 0 ? -result : result
}
function contrast(color: string): string {
  const hex = color.replace(/^#/, "")
  const brightness = [299, 587, 114].reduce((sum, weight, index) => sum + Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16) * weight, 0) / 1000
  return brightness >= 128 ? "#000000" : "#FFFFFF"
}

export function GeneratedAvatar(props: Omit<ComponentProps<"svg">, "size"> & {
  name: string
  variant?: "beam" | "bauhaus"
  colors: string[]
  size?: string | number
  focusable?: "false" | "true"
}) {
  const id = createUniqueId()
  const seed = createMemo(() => hashCode(props.name))
  const color = (offset: number) => props.colors[(seed() + offset) % props.colors.length] ?? "currentColor"
  const size = createMemo(() => props.variant === "beam" ? 36 : 80)
  const shapes = createMemo(() => Array.from({ length: 4 }, (_, index) => ({
    color: color(index),
    x: unit(seed() * (index + 1), 40 - (index + 17), 1),
    y: unit(seed() * (index + 1), 40 - (index + 17), 2),
    rotate: unit(seed() * (index + 1), 360),
    square: digit(seed(), 2) % 2 === 0,
  })))
  const beam = createMemo(() => {
    const x = unit(seed(), 10, 1)
    const y = unit(seed(), 10, 2)
    const translateX = x < 5 ? x + 4 : x
    const translateY = y < 5 ? y + 4 : y
    return {
      x: translateX,
      y: translateY,
      circle: digit(seed(), 1) % 2 === 0,
      openMouth: digit(seed(), 2) % 2 === 0,
      faceX: translateX > 6 ? translateX / 2 : unit(seed(), 8, 1),
      faceY: translateY > 6 ? translateY / 2 : unit(seed(), 7, 2),
      faceColor: contrast(color(0)),
    }
  })
  return (
    <svg viewBox={`0 0 ${size()} ${size()}`} width={props.size ?? 32} height={props.size ?? 32} fill="none" role="img" xmlns="http://www.w3.org/2000/svg" {...omit(props, "name", "variant", "colors", "size")}>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={size()} height={size()}><rect width={size()} height={size()} rx={size() * 2} fill="#FFFFFF" /></mask>
      <g mask={`url(#${id})`}>
        {props.variant === "beam"
          ? (
              <>
                <rect width="36" height="36" fill={color(13)} />
                <rect width="36" height="36" fill={color(0)} rx={beam().circle ? 36 : 6} transform={`translate(${beam().x} ${beam().y}) rotate(${unit(seed(), 360)} 18 18) scale(${1 + unit(seed(), 3) / 10})`} />
                <g transform={`translate(${beam().faceX} ${beam().faceY}) rotate(${unit(seed(), 10, 3)} 18 18)`}>
                  {beam().openMouth
                    ? <path d={`M15 ${19 + unit(seed(), 3)}c2 1 4 1 6 0`} stroke={beam().faceColor} fill="none" stroke-linecap="round" />
                    : <path d={`M13,${19 + unit(seed(), 3)} a1,0.75 0 0,0 10,0`} fill={beam().faceColor} />}
                  <rect x={14 - unit(seed(), 5)} y="14" width="1.5" height="2" rx="1" stroke="none" fill={beam().faceColor} />
                  <rect x={20 + unit(seed(), 5)} y="14" width="1.5" height="2" rx="1" stroke="none" fill={beam().faceColor} />
                </g>
              </>
            )
          : (
              <>
                <rect width="80" height="80" fill={shapes()[0]!.color} />
                <rect x="10" y="30" width="80" height={shapes()[1]!.square ? 80 : 10} fill={shapes()[1]!.color} transform={`translate(${shapes()[1]!.x} ${shapes()[1]!.y}) rotate(${shapes()[1]!.rotate} 40 40)`} />
                <circle cx="40" cy="40" r="16" fill={shapes()[2]!.color} transform={`translate(${shapes()[2]!.x} ${shapes()[2]!.y})`} />
                <line x1="0" y1="40" x2="80" y2="40" stroke-width="2" stroke={shapes()[3]!.color} transform={`translate(${shapes()[3]!.x} ${shapes()[3]!.y}) rotate(${shapes()[3]!.rotate} 40 40)`} />
              </>
            )}
      </g>
    </svg>
  )
}
