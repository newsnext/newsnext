/// <reference types="vite/client" />
/// <reference lib="webworker" />
/// <reference types="unplugin-icons/types/react" />

interface ImportMetaEnv {
  readonly VITE_ENABLE_REACT_SCAN?: string
}

declare module "*.svg?url&raw" {
  const content: string
  export default content
}
