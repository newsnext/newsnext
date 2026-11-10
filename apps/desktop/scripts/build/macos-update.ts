import type { Config } from "mygo-cli"
import { $ } from "bun"
import { Buffer } from "node:buffer"
import { createHash, createPrivateKey, sign } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import process from "node:process"
import { releaseNotes, validateReleaseKeys } from "./updates"

// Archive the final Xcode-signed App, after extension embedding. The updater's
// full-archive format and signature follow MyGo's updater contract.
export async function writeMacUpdate(config: Config, directory: string, target: string, application: string, secret = process.env.MYGO_UPDATER_PRIVATE_KEY): Promise<void> {
  if (!config.updates || !secret) return
  validateReleaseKeys(config.updates.publicKey, secret)
  const version = config.version!
  const name = `${config.slug}-${version}-${target}.tar.gz`
  const archive = join(directory, name)
  await $`tar -czf ${archive} --no-xattrs -C ${directory} ${basename(application)}`.env({ ...process.env, COPYFILE_DISABLE: "1" })
  const digest = createHash("sha256")
  for await (const chunk of Bun.file(archive).stream()) digest.update(chunk)
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(secret.trim(), "base64").subarray(0, 32)]), format: "der", type: "pkcs8" })
  const updates = config.updates
  const url = updates.url
    ? `${updates.url.replace(/\/$/, "")}/${name}`
    : `https://github.com/${updates.github}/releases/download/${updates.tagPrefix ?? "v"}${version}/${name}`
  const notes = releaseNotes(await readFile(join(import.meta.dirname, "../../../..", "CHANGELOG.md"), "utf8"), version)
  await writeFile(join(directory, `update-${target}.json`), `${JSON.stringify({ version, notes, date: new Date().toISOString(), url, size: Bun.file(archive).size, signature: sign(null, digest.digest(), key).toString("base64") }, null, 2)}\n`)
}
