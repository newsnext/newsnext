import type { HtmlRequest } from "./html"
import type { HashAlgorithm } from "./utils/hash"

interface ProcessingHost {
  uuid: () => string
  nanoid: (size?: number, alphabet?: string) => string
  hash: (text: string, algorithm: HashAlgorithm) => string
  stripHtml: (html: string) => string
  htmlDom: (request: HtmlRequest) => unknown
}

declare const __newsnextProcessing: ProcessingHost

/** The daemon installs this execution-local host before evaluating SDK modules. */
export function processingHost(): ProcessingHost {
  if (typeof __newsnextProcessing === "undefined") throw new Error("This operation requires the NewsNext script runtime")
  return __newsnextProcessing
}
