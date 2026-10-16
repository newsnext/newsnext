import type { SourcePermissionRequest, SourcePermissionTarget } from "@/lib/source"
import { useCallback, useEffect, useMemo, useState } from "react"
import { getPermissionRequestForSource, hasSourcePermission, requestSourcePermission } from "@/lib/source"

export interface SourcePermissionState {
  canLoad: boolean
  missingPermission?: SourcePermissionRequest
  requestPermission: () => Promise<boolean>
}
export function useSourcePermission(source: SourcePermissionTarget, params: Record<string, unknown>): SourcePermissionState {
  const key = JSON.stringify(getPermissionRequestForSource(source, params) ?? null)
  const request = useMemo(() => (JSON.parse(key) ?? undefined) as SourcePermissionRequest | undefined, [key])
  const [state, setState] = useState<{
    key: string
    granted?: boolean
  }>({ key })
  const granted = state.key === key ? state.granted : undefined
  useEffect(() => {
    let active = true
    void hasSourcePermission(request).then((value) => {
      if (active)
        setState({ key, granted: value })
    }).catch((error) => {
      console.error(error)
      if (active)
        setState({ key, granted: false })
    })
    return () => {
      active = false
    }
  }, [key, request])
  const authorize = useCallback(async () => {
    const granted = await requestSourcePermission(request)
    setState({ key, granted })
    return granted
  }, [key, request])
  return { canLoad: granted === true, missingPermission: granted === false ? request : undefined, requestPermission: authorize }
}
