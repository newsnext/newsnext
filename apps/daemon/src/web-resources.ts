import { Buffer } from "node:buffer"
import { extname } from "node:path"
import { LRUCache } from "@newsnext/shared/memory-cache"
import { readBounded } from "./files.ts"

type Encoding = "br" | "gzip" | "identity"
const contentTypes: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" }
export const contentType = (file: string) => contentTypes[extname(file)] ?? "application/octet-stream"
export function resourceCacheControl(path: string): string {
  if (path.endsWith(".html")) return "no-store"
  const extension = path.lastIndexOf(".")
  const versioned = path.startsWith("/assets/") && extension > path.lastIndexOf("/") && /^-[\w-]{8}$/.test(path.slice(extension - 9, extension))
  return versioned ? "public, max-age=31536000, immutable" : "public, max-age=3600"
}

export function acceptedEncodings(header: string | null): Encoding[] {
  if (!header) return ["identity"]
  const qualities = new Map<string, number>()
  for (const item of header.toLowerCase().split(",")) {
    const [name, ...parameters] = item.trim().split(";")
    const weight = parameters.find(parameter => parameter.trim().startsWith("q="))
    const quality = weight ? Number(weight.trim().slice(2)) : 1
    qualities.set(name!.trim(), Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0)
  }
  const choices: { encoding: Encoding, quality: number }[] = ["br", "gzip"].map(encoding => ({ encoding: encoding as Encoding, quality: qualities.get(encoding) ?? qualities.get("*") ?? 0 }))
  if (qualities.has("identity")) choices.push({ encoding: "identity", quality: qualities.get("identity")! })
  const accepted = choices.filter(choice => choice.quality > 0).sort((left, right) => right.quality - left.quality).map(choice => choice.encoding)
  if (!qualities.has("identity") && qualities.get("*") !== 0) accepted.push("identity")
  return accepted
}

function notModified(request: Request, etag: string, modified: number): boolean {
  const match = request.headers.get("if-none-match")
  if (match !== null) return match.split(",").some(value => value.trim() === "*" || value.trim().replace(/^W\//, "") === etag.replace(/^W\//, ""))
  const since = Date.parse(request.headers.get("if-modified-since") ?? "")
  return Number.isFinite(since) && Math.floor(modified / 1000) * 1000 <= since
}

function rewriteInsightDocument(body: Buffer): Buffer<ArrayBuffer> {
  let linked = false
  const html = new HTMLRewriter()
    .on("link[href]", { element: (element) => {
      if (["/insights/newsnext.css", "../newsnext.css"].includes(element.getAttribute("href") ?? "")) linked = true
    } })
    .on("head", { element: (element) => {
      element.onEndTag((tag) => {
        if (!linked) tag.before("<link rel=\"stylesheet\" href=\"/insights/newsnext.css\">", { html: true })
      })
    } })
    .transform(body.toString("utf8"))
  return Buffer.from(html)
}

export class WebResources {
  private documents = new LRUCache<string, Buffer<ArrayBuffer>, string>({
    max: 64,
    maxSize: 32 * 1024 * 1024,
    sizeCalculation: body => body.byteLength,
    fetchMethod: async (_key, _previous, { context }) => rewriteInsightDocument(await readBounded(context)),
  })

  async serve(request: Request, path: string, headers: Headers, options: { precompressed?: boolean, rewriteHtml?: boolean, maxSize?: number } = {}): Promise<Response> {
    const original = Bun.file(path)
    const info = await original.stat()
    if (!info.isFile()) throw Object.assign(new Error("Resource is not a file"), { code: "ENOENT" })
    if (info.size > (options.maxSize ?? Infinity)) throw Object.assign(new Error("File exceeds size limit"), { code: "EFBIG" })
    let file = original
    let selected = info
    let encoding: Encoding | undefined
    const choices = acceptedEncodings(request.headers.get("accept-encoding"))
    if (options.precompressed) headers.append("Vary", "Accept-Encoding")
    for (const choice of choices) {
      if (choice === "identity") {
        encoding = choice
        break
      }
      if (!options.precompressed || request.headers.has("range")) continue
      const variant = Bun.file(`${path}.${choice === "gzip" ? "gz" : "br"}`)
      try {
        const compressed = await variant.stat()
        if (!compressed.isFile() || compressed.size >= info.size) continue
        file = variant
        selected = compressed
        encoding = choice
        break
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
      }
    }
    if (!encoding) return new Response(null, { status: 406, headers })
    if (encoding !== "identity") headers.set("Content-Encoding", encoding)
    const revision = `${info.size}-${info.mtimeMs}-${info.ctimeMs}`
    if (!headers.get("cache-control")?.includes("no-store")) {
      const etag = `W/"${revision}-${encoding}"`
      headers.set("ETag", etag)
      headers.set("Last-Modified", info.mtime.toUTCString())
      if (notModified(request, etag, info.mtimeMs)) return new Response(null, { status: 304, headers })
    }
    if (options.rewriteHtml) {
      const key = `${path}\0${revision}`
      const body = (await this.documents.fetch(key, { context: path }))!
      headers.set("Content-Length", String(body.byteLength))
      return new Response(request.method === "HEAD" ? null : body, { headers })
    }
    headers.set("Content-Length", String(selected.size))
    return new Response(request.method === "HEAD" ? null : file, { headers })
  }

  clear(): void {
    this.documents.clear()
  }
}
