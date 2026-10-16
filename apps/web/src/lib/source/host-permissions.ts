import type { SourceCapabilities } from "@newsnext/sdk/models"

const CAPABILITY_HOST_PATTERN = /^(?:\*|(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/i

export function normalizeCapabilityHost(host: string): string | undefined {
  const normalizedHost = host.trim().toLowerCase()
  return CAPABILITY_HOST_PATTERN.test(normalizedHost) ? normalizedHost : undefined
}

export function getHostPermissionOrigins(
  capabilities: Pick<SourceCapabilities, "cookies" | "network">,
): string[] {
  const hosts = [
    ...capabilities.network,
    ...capabilities.cookies,
  ]
    .map(normalizeCapabilityHost)
    .filter((host): host is string => host !== undefined)

  return [...new Set(hosts.map(host => `*://${host}/*`))]
}
