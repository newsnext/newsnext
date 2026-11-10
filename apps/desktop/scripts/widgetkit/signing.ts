import { lstat } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"

export function widgetSigningIdentity() {
  const identities = Bun.spawnSync(["security", "find-identity", "-v", "-p", "codesigning"]).stdout.toString()
  const candidates = [...identities.matchAll(/([A-F0-9]{40}) "((?:Apple Development|Developer ID Application):[^"]+)"/g)]
  const requested = process.env.NEWSNEXT_MACOS_SIGNING_IDENTITY
  const signing = requested ? candidates.find(match => match[1] === requested || match[2] === requested) : candidates.length === 1 ? candidates[0] : undefined
  if (requested && !signing) throw new Error("The requested Apple signing identity is not available")
  if (candidates.length > 1 && !requested) throw new Error("Set NEWSNEXT_MACOS_SIGNING_IDENTITY to select the WidgetKit development identity")
  if (!signing) throw new Error("WidgetKit requires an available Apple signing identity; configure NEWSNEXT_MACOS_SIGNING_IDENTITY")
  const certificate = Bun.spawnSync(["security", "find-certificate", "-c", signing[2]!, "-p"]).stdout
  const subject = Bun.spawnSync(["openssl", "x509", "-noout", "-subject", "-nameopt", "RFC2253"], { stdin: certificate }).stdout.toString()
  const team = subject.match(/(?:^|,)OU=([A-Z0-9]{10})(?:,|$)/)?.[1]
  if (!team) throw new Error("The signing identity has no Apple development team")
  return { hash: signing[1]!, team, developmentSigning: signing[2]!.startsWith("Apple Development:") }
}

export async function signWidgetResources(application: string, signing: ReturnType<typeof widgetSigningIdentity>): Promise<void> {
  const directory = join(application, "Contents/Resources")
  for await (const relative of new Bun.Glob("**/*").scan({ cwd: directory, onlyFiles: true })) {
    const path = join(directory, relative)
    if (!(await lstat(path)).isFile()) continue
    const magic = new Uint8Array(await Bun.file(path).slice(0, 4).arrayBuffer())
    if (magic.length !== 4 || !["207,250,237,254", "206,250,237,254", "202,254,186,190", "190,186,254,202"].includes(String(magic))) continue
    const signed = Bun.spawnSync(["codesign", "--force", "--sign", signing.hash, "--options", "runtime", signing.developmentSigning ? "--timestamp=none" : "--timestamp", path])
    if (signed.exitCode !== 0) throw new Error(`Native resource signing failed: ${relative}\n${signed.stderr.toString()}`)
  }
}
