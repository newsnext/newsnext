import type { UpdatesConfig } from "mygo-cli"
import { Buffer } from "node:buffer"
import { createPrivateKey, createPublicKey, timingSafeEqual } from "node:crypto"
import process from "node:process"

export const desktopUpdateRepository = "newsnext/app"

function decodeKey(value: string, size: number, label: string): Buffer {
  const normalized = value.trim()
  const bytes = Buffer.from(normalized, "base64")
  if (bytes.length !== size || bytes.toString("base64") !== normalized) throw new Error(`Invalid Ed25519 update ${label} key`)
  return bytes
}

export function desktopUpdates(production: boolean, publicKey?: string): UpdatesConfig | undefined {
  if (!production || !publicKey?.trim()) return undefined
  decodeKey(publicKey, 32, "public")
  return {
    publicKey: publicKey.trim(),
    github: desktopUpdateRepository,
    changelog: "../../CHANGELOG.md",
    deltas: process.platform === "darwin" ? 0 : undefined,
  }
}

/** Check a release's signing identity without exposing its private key in output. */
export function validateReleaseKeys(publicKey: string, privateKey: string): void {
  const expected = decodeKey(publicKey, 32, "public")
  const secret = decodeKey(privateKey, 64, "private")
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), secret.subarray(0, 32)]), format: "der", type: "pkcs8" })
  const actual = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32)
  if (!timingSafeEqual(actual, expected) || !timingSafeEqual(secret.subarray(32), expected)) throw new Error("Update signing keys do not match")
}

export function releaseNotes(changelog: string, version: string): string {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex(line => line === `## ${version}`)
  if (start < 0) throw new Error(`CHANGELOG.md needs release notes for ${version}`)
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "))
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim()
  if (!notes) throw new Error(`Release notes for ${version} must not be empty`)
  return notes
}
