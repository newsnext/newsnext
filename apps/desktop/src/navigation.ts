export function externalUrl(value: unknown): string | undefined {
  if (typeof value !== "string")
    return
  try {
    const url = new URL(value)
    if (["http:", "https:", "mailto:"].includes(url.protocol))
      return url.href
  } catch {}
}
