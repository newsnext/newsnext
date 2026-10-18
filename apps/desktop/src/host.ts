import type * as Host from "@newsnext/daemon/host"

// Keep the packaged host interfaces in the runtime's shared module graph.
const module = import.meta.url.endsWith(".ts")
  ? "@newsnext/daemon/host"
  : new URL("../daemon/host.js", import.meta.url).href

// eslint-disable-next-line antfu/no-top-level-await -- Load shared interfaces before native initialization.
export const { configFor, defaultConfigRoot, desktopEndpoint, desktopPausePath, endpointPath, errorInfo, isWebServerChange, launcherText, pauseDesktop, rpcCall, RpcPeer, scopedIpcName } = await import(module) as typeof Host
