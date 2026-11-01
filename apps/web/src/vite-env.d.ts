/// <reference types="vite/client" />
declare module "*.svg?url&raw" {
  const content: string
  export default content
}
