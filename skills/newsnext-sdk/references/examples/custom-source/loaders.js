export async function loadLatest(_params, ctx) {
  const response = await ctx.fetch.get("https://example.com/items").json()
  return { items: response.items.map(item => ({ ...item, url: ctx.resolveUrl(item.url) })) }
}
