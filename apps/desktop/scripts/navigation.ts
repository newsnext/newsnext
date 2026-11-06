export function desktopDevelopmentUrl(value: string | null | undefined, production: boolean): string | undefined {
  if (production || !value) return
  const url = new URL(value)
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("NEWSNEXT_DEV_WEB_URL must be a loopback HTTP origin")
  }
  return `${url.origin}/`
}
