import { Buffer } from "node:buffer"
import { generateKeyPairSync } from "node:crypto"
import { expect, it } from "bun:test"
import { desktopUpdates, releaseNotes, validateReleaseKeys } from "./updates.ts"

function keys() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32)
  const publicBytes = publicKey.export({ format: "der", type: "spki" }).subarray(-32)
  return { publicKey: publicBytes.toString("base64"), privateKey: Buffer.concat([seed, publicBytes]).toString("base64") }
}

it("only enables signed updates for production builds with an actual public key", () => {
  const key = keys()
  expect(desktopUpdates(false, key.publicKey)).toBeUndefined()
  expect(desktopUpdates(true)).toBeUndefined()
  expect(desktopUpdates(true, key.publicKey)).toMatchObject({ publicKey: key.publicKey, github: "newsnext/app" })
  for (const invalid of ["placeholder", "a".repeat(44), `${key.publicKey}!`]) expect(() => desktopUpdates(true, invalid)).toThrow("Invalid Ed25519")
})

it("rejects mismatched or malformed signing keys before building a release", () => {
  const first = keys()
  const second = keys()
  expect(() => validateReleaseKeys(first.publicKey, first.privateKey)).not.toThrow()
  expect(() => validateReleaseKeys(first.publicKey, second.privateKey)).toThrow("do not match")
  expect(() => validateReleaseKeys(first.publicKey, "private")).toThrow("Invalid Ed25519")
})

it("requires nonempty release notes matching the exact desktop version", () => {
  expect(releaseNotes("# Changelog\n\n## 1.0.0\n\n- Current\n\n## 0.9.0\n- Earlier", "1.0.0")).toBe("- Current")
  expect(() => releaseNotes("## 1.0.01\n- Different", "1.0.0")).toThrow("needs release notes")
  expect(() => releaseNotes("## 1.0.0\n\n## 0.9.0\n- Earlier", "1.0.0")).toThrow("must not be empty")
})
