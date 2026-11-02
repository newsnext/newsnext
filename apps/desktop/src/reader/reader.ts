import type { DefuddleResponse } from "defuddle"
import Defuddle from "defuddle"
import DOMPurify from "dompurify"
import { readerStyles } from "./styles"

interface ReaderOptions {
  enabled: boolean
  dark: boolean
  reduceMotion: boolean
  textScale: number
  label: string
}

function extractArticle(doc: Document): DefuddleResponse | undefined {
  if (!doc.body || doc.getElementsByTagName("*").length > 50_000)
    return
  const article = new Defuddle(doc.cloneNode(true) as Document, {
    url: doc.URL,
    useAsync: false,
    includeReplies: false,
    removeSmallImages: false,
  }).parse()
  const content = new DOMParser().parseFromString(article.content, "text/html")
  if ((content.body.textContent ?? "").trim().length < 120)
    return
  return article
}

function waitForArticle(doc: Document, signal: AbortSignal): Promise<DefuddleResponse | undefined> {
  const article = extractArticle(doc)
  if (article || signal.aborted)
    return Promise.resolve(article)
  return new Promise((resolve) => {
    let debounce: ReturnType<typeof setTimeout>
    let deadline: ReturnType<typeof setTimeout>
    const aborted = (): void => finish()
    const observer = new MutationObserver(() => {
      clearTimeout(debounce)
      debounce = setTimeout(() => {
        const result = extractArticle(doc)
        if (result)
          finish(result)
      }, 250)
    })
    function finish(result?: DefuddleResponse): void {
      observer.disconnect()
      clearTimeout(deadline)
      clearTimeout(debounce)
      signal.removeEventListener("abort", aborted)
      resolve(result)
    }
    deadline = setTimeout(finish, 6000)
    observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true })
    signal.addEventListener("abort", aborted, { once: true })
  })
}

function readerContent(doc: Document, article: DefuddleResponse): HTMLElement {
  const main = doc.createElement("main")
  main.lang = article.language || doc.documentElement.lang
  const header = doc.createElement("header")
  const source = doc.createElement("a")
  source.className = "source"
  source.href = doc.URL
  source.textContent = article.site || new URL(doc.URL).hostname
  const title = doc.createElement("h1")
  title.textContent = article.title || doc.title
  header.append(source, title)
  if (article.author || article.published) {
    const byline = doc.createElement("div")
    byline.className = "byline"
    byline.textContent = [article.author, article.published].filter(Boolean).join(" · ")
    header.append(byline)
  }
  const body = doc.createElement("article")
  body.append(DOMPurify.sanitize(article.content, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "select", "textarea", "iframe", "video", "audio"],
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  }))
  for (const element of body.querySelectorAll("[href], [src], [srcset]")) {
    element.removeAttribute("srcset")
    for (const attribute of ["href", "src"]) {
      const value = element.getAttribute(attribute)
      if (!value)
        continue
      try {
        const url = new URL(value, doc.baseURI)
        const allowed = attribute === "href" ? ["https:", "http:", "mailto:"] : ["https:", "http:", "data:"]
        if (allowed.includes(url.protocol))
          element.setAttribute(attribute, url.href)
        else
          element.removeAttribute(attribute)
      } catch {
        element.removeAttribute(attribute)
      }
    }
  }
  main.append(header)
  try {
    const cover = new URL(article.image, doc.baseURI)
    if (article.image && ["https:", "http:"].includes(cover.protocol)
      && !Array.from(body.querySelectorAll("img")).some(image => image.src === cover.href)) {
      const image = doc.createElement("img")
      image.src = cover.href
      image.alt = ""
      main.append(image)
    }
  } catch {
    // Invalid optional cover metadata does not hide the article.
  }
  main.append(body)
  return main
}

/** The original document stays mounted; a modal reading surface owns focus. */
export function createReader(doc: Document = document) {
  let panel: { host: HTMLElement, dialog: HTMLDialogElement, main: HTMLElement, scroll: ScrollToOptions } | undefined
  let request: AbortController | undefined
  let fade: Animation | undefined
  let textMotion: Animation | undefined

  return async (options: ReaderOptions): Promise<boolean> => {
    request?.abort()
    const current = new AbortController()
    request = current
    if (options.enabled && !panel) {
      const article = await waitForArticle(doc, current.signal)
      if (!article || current.signal.aborted)
        return false
      const host = doc.createElement("newsnext-reader")
      const shadow = host.attachShadow({ mode: "open" })
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(readerStyles)
      shadow.adoptedStyleSheets = [sheet]
      const dialog = doc.createElement("dialog")
      dialog.setAttribute("aria-label", options.label)
      dialog.style.opacity = "0"
      dialog.addEventListener("cancel", event => event.preventDefault())
      const main = readerContent(doc, article)
      dialog.append(main)
      shadow.append(dialog)
      doc.documentElement.append(host)
      const scroll = { left: doc.defaultView!.scrollX, top: doc.defaultView!.scrollY, behavior: "instant" as const }
      panel = { host, dialog, main, scroll }
      dialog.showModal()
    }
    if (!panel)
      return false
    const surface = panel
    surface.dialog.dataset.dark = String(options.dark)
    surface.dialog.style.fontSize = `${19 * options.textScale}px`
    if (options.enabled && !fade && surface.dialog.style.opacity === "1")
      return true
    const opacity = getComputedStyle(surface.dialog).opacity
    const textStyle = getComputedStyle(surface.main)
    const textOpacity = textMotion ? textStyle.opacity : options.enabled ? "0" : "1"
    const transform = textMotion ? textStyle.transform : options.enabled ? "translateY(12px)" : "translateY(0)"
    fade?.cancel()
    textMotion?.cancel()
    surface.dialog.style.opacity = opacity
    if (!options.reduceMotion) {
      const timing = { duration: options.enabled ? 260 : 180, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" as const }
      fade = surface.dialog.animate([{ opacity }, { opacity: options.enabled ? 1 : 0 }], timing)
      textMotion = surface.main.animate([
        { opacity: textOpacity, transform },
        { opacity: options.enabled ? 1 : 0, transform: options.enabled ? "translateY(0)" : "translateY(8px)" },
      ], timing)
      await fade.finished.catch(() => {})
    }
    if (current.signal.aborted)
      return false
    surface.dialog.style.opacity = options.enabled ? "1" : "0"
    fade?.cancel()
    textMotion?.cancel()
    fade = textMotion = undefined
    if (!options.enabled) {
      surface.dialog.close()
      surface.host.remove()
      doc.defaultView!.scrollTo(surface.scroll)
      panel = undefined
    }
    return options.enabled
  }
}
