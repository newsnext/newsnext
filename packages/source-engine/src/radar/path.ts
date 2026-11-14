import { match } from "path-to-regexp"

/** Share path syntax and wildcard values between Source validation and matching. */
export function compileRadarPath(pattern: string): (pathname: string) => Record<string, string> | null {
  const matcher = match<Record<string, string | string[]>>(pattern)
  return (pathname) => {
    const result = matcher(pathname)
    return result
      ? Object.fromEntries(Object.entries(result.params).map(([key, value]) => [key, Array.isArray(value) ? value.join("/") : value]))
      : null
  }
}
