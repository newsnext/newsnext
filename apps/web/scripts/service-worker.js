/* global precache */
const prefix = "newsnext-web-"
const cacheName = prefix + precache.version
const paths = new Set(precache.paths)

globalThis.addEventListener("install", (event) => {
  event.waitUntil(install())
})

async function install() {
  const cache = await caches.open(cacheName)
  // Reuse the browser's immutable HTTP cache for content-hashed bundles.
  const requests = precache.paths.map(path => new Request(path, {
    cache: path.startsWith("/assets/") ? "default" : "reload",
    priority: "low",
  }))
  try {
    await cache.addAll(requests)
  } catch (error) {
    if (!(await cache.keys()).length) await caches.delete(cacheName)
    throw error
  }
  await globalThis.skipWaiting()
}

globalThis.addEventListener("activate", (event) => {
  event.waitUntil(activate())
})

async function activate() {
  // Keep the previous build for lazy imports in tabs that haven't refreshed yet.
  const older = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName)
  await Promise.all(older.slice(0, -1).map(key => caches.delete(key)))
  await globalThis.registration.navigationPreload?.enable().catch(() => {})
  await globalThis.clients.claim()
  for (const client of await globalThis.clients.matchAll({ type: "window" }))
    client.postMessage({ type: "newsnext-version", version: precache.version })
}

async function asset(request, current) {
  try {
    const keys = current ? [cacheName] : await caches.keys()
    for (const key of keys) {
      if (!key.startsWith(prefix)) continue
      const cached = await caches.match(request, { cacheName: key })
      if (cached) return cached
    }
  } catch { /* Storage can be unavailable in private browsing. */ }
  return fetch(request)
}

async function navigate(event) {
  try {
    return await event.preloadResponse ?? await fetch(event.request)
  } catch {
    return offlinePage()
  }
}

globalThis.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET" || request.headers.has("range")) return
  const url = new URL(request.url)
  if (url.origin !== globalThis.location.origin) return
  if (request.mode === "navigate") {
    if (request.destination === "document" && /^\/(?:index\.html|board\/[^/]+\/?)?$/.test(url.pathname))
      event.respondWith(navigate(event))
    return
  }
  if (url.search) return
  const current = paths.has(url.pathname)
  if (current || /^\/assets\/[^/]+-[\w-]{8}\.(js|css|woff2?|ttf|otf)$/.test(url.pathname))
    event.respondWith(asset(request, current))
})

function offlinePage() {
  const language = navigator.language
  const [lang, message, retry] = /^zh-(?:TW|HK|MO|Hant)/i.test(language)
    ? ["zh-Hant", "無法連線至 NewsNext。請檢查網路連線，並確認 NewsNext 正在執行。", "重試"]
    : /^zh/i.test(language)
      ? ["zh-Hans", "无法连接到 NewsNext。请检查网络连接，并确认 NewsNext 正在运行。", "重试"]
      : ["en", "Check your connection and make sure NewsNext is running.", "Retry"]
  return new Response(`<!doctype html>
<html lang="${lang}">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>NewsNext</title>
  <style>
    body { margin: 0; min-height: 100svh; display: grid; place-items: center; font: 1rem system-ui; text-align: center }
    main { padding: 1.5rem }
    h1 { font-size: 1.5rem }
  </style>
  <main>
    <h1>NewsNext</h1>
    <p>${message}</p>
    <a href="">${retry}</a>
  </main>
</html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
}
