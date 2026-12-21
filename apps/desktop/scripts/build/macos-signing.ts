export interface MacOSSigning {
  identity: string
  notaryProfile?: string
}

export function macOSSigning(identities: string, production: boolean, env: Record<string, string | undefined>): MacOSSigning {
  const type = production ? "Developer ID Application" : "Apple Development"
  const variable = production ? "NEWSNEXT_MACOS_SIGNING_IDENTITY" : "NEWSNEXT_MACOS_DEVELOPMENT_SIGNING_IDENTITY"
  const requested = env[variable]?.trim().toUpperCase()
  const matches = new Set<string>()
  for (const [, fingerprint, certificate] of identities.matchAll(/^\s*\d+\)\s+([A-F0-9]{40})\s+"([^":]+):/gm)) {
    if (certificate === type && fingerprint && (!requested || requested === fingerprint)) matches.add(fingerprint)
  }
  const [identity] = matches
  if (!identity) throw new Error(`No matching ${type} identity. Check the keychain and ${variable}.`)
  if (matches.size > 1) throw new Error(`Multiple ${type} identities. Set ${variable} to the certificate fingerprint.`)
  return production ? { identity, notaryProfile: env.NEWSNEXT_MACOS_NOTARY_PROFILE?.trim() || "newsnext" } : { identity }
}
