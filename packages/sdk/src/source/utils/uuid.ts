import { processingHost } from "../processing"

/** Generates a cryptographically random UUID v4 in its standard hyphenated form. */
export function uuid(): string {
  return processingHost().uuid()
}
