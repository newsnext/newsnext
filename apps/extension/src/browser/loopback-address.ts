export function loopbackHttpOrigin(value: unknown): string {
  if (typeof value !== "string")
    throw new Error("NewsNext requires a loopback HTTP address")
  const url = URL.parse(value)
  if (!url || url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("NewsNext requires a loopback HTTP address")
  return url.origin
}
