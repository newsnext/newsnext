export const BROWSER_IDENTITY_META_NAME = "newsnext-browser-identity"

export interface BrowserIdentityRequest {
  origin: string
  challenge: string
}

export function parseBrowserIdentityRequest(value: unknown): BrowserIdentityRequest {
  if (!value || typeof value !== "object" || !("origin" in value) || !("challenge" in value)
    || typeof value.origin !== "string" || typeof value.challenge !== "string"
    || !/^[0-9a-f]{32}$/i.test(value.challenge)) {
    throw new Error("Invalid browser identity request")
  }
  const url = new URL(value.origin)
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== value.origin)
    throw new Error("Browser identity requires an HTTP or HTTPS origin")
  return { origin: url.origin, challenge: value.challenge }
}
