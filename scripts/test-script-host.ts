import { createHash } from "node:crypto"
import { TextDecoder } from "node:util"

// Unit tests use toolchain codecs; production installs the Go host.
Object.assign(globalThis, {
  __newsnextHost: {
    decodeText: (value: Uint8Array, encoding: string) => new TextDecoder(encoding).decode(value),
    hash: (algorithm: string, value: string) => createHash(algorithm.toLowerCase().replaceAll("-", "")).update(value).digest("hex"),
    parseXml: (value: string | Uint8Array) => Bun.XML.parse(value),
  },
})
