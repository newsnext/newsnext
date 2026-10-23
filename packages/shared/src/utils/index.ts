export const DEFAULT_FAVICON_URL_TEMPLATE = "https://favicon.im/{hostname}?larger=true"
export { feedEntityIdentity, feedEntityPart, feedInfoParts } from "./information"
export { informationFieldEntries } from "./information-fields"

export function getFavicon(
  url: string | URL,
  template = DEFAULT_FAVICON_URL_TEMPLATE,
): string {
  try {
    const parsedUrl = new URL(url)
    const resolved = template
      .replaceAll("{hostname}", parsedUrl.hostname)
      .replaceAll("{origin}", encodeURIComponent(parsedUrl.origin))
      .replaceAll("{url}", encodeURIComponent(parsedUrl.href))

    return template.trim() ? new URL(resolved).href : ""
  } catch {
    return ""
  }
}

export * from "./text"
