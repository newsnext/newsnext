import { isIP } from "node:net"

function loopbackAddress(value: string): boolean {
  const address = value.toLowerCase().replace(/^::ffff:/, "")
  return address === "::1" || (isIP(address) === 4 && address.startsWith("127."))
}

/** Both the socket peer and requested host must be local; ignore proxy headers. */
export function isLocalWebRequest(remoteAddress: string | undefined, host: string | undefined): boolean {
  if (!remoteAddress || !host || !loopbackAddress(remoteAddress)) return false
  try {
    const hostname = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "")
    return hostname === "localhost" || loopbackAddress(hostname)
  } catch {
    return false
  }
}
