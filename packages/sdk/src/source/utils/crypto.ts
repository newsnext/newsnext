/// <reference types="bun" />

export function md5(s: string): string {
  return Bun.MD5.hash(s, "hex")
}

type Algorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"
export async function myCrypto(s: string, algorithm: Algorithm): Promise<string> {
  return new Uint8Array(await crypto.subtle.digest(algorithm, new TextEncoder().encode(s))).toHex()
}
