function loopbackURL(value: unknown, host: "localhost" | "127.0.0.1", search: string): URL {
  const url = typeof value === "string" ? URL.parse(value) : null
  if (!url || url.protocol !== "http:" || url.hostname !== host || url.username || url.password || url.pathname !== "/" || url.search !== search || url.hash)
    throw new Error("NewsNext requires a loopback HTTP address")
  return url
}

export function localWebURL(value: unknown, search: "" | "?radar=1" = ""): URL {
  return loopbackURL(value, "localhost", search)
}

export function loopbackHttpOrigin(value: unknown): string {
  return loopbackURL(value, "127.0.0.1", "").origin
}
