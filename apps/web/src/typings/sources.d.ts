// Provider definitions are validated by the SDK before entering the catalog.
declare module "@sources/*.js" {
  const provider: unknown
  export default provider
}

declare module "@sources/*.mjs" {
  const provider: unknown
  export default provider
}
