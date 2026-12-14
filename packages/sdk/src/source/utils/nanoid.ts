import { processingHost } from "../processing"

/** Generates a secure Nano ID; defaults to 21 URL-safe characters. Custom alphabets require 2–256 unique characters. */
export function nanoid(size?: number, alphabet?: string): string {
  return processingHost().nanoid(size, alphabet)
}
