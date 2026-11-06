import { scriptHost } from "@newsnext/shared/script-host"

export type HashAlgorithm = "MD5" | "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"

export function hash(text: string, algorithm: HashAlgorithm): string {
  return scriptHost().hash(algorithm, text)
}
