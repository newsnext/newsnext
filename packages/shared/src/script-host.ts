interface ScriptHost {
  decodeText: (data: Uint8Array, encoding: string) => string
  hash: (algorithm: string, text: string) => string
  parseXml: (text: string | Uint8Array) => Record<string, unknown>
}

export function scriptHost(): ScriptHost {
  const host = (globalThis as unknown as { __newsnextHost?: ScriptHost }).__newsnextHost
  if (!host) throw new Error("This operation requires the NewsNext script host")
  return host
}
