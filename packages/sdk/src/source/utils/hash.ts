import { createHash } from "node:crypto"

export type HashAlgorithm = "MD5" | "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"

export function hash(text: string, algorithm: HashAlgorithm): string {
  return createHash(algorithm.toLowerCase().replaceAll("-", "")).update(text).digest("hex")
}
