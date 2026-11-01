import { cn as mergeClasses } from "tailwind-variants"

function classes(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value)
  if (Array.isArray(value))
    return value.map(classes).filter(Boolean).join(" ")
  if (value && typeof value === "object")
    return Object.entries(value).filter(([, enabled]) => enabled).map(([name]) => name).join(" ")
  return ""
}
export function cn(...values: unknown[]): string {
  return mergeClasses(...values.map(classes))
}
