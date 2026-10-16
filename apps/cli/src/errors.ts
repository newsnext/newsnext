export class AppError extends Error {
  readonly code: string
  readonly rpcCode: number
  constructor(code: string, message: string, rpcCode = -32000) {
    super(message)
    this.name = "NewsNextError"
    this.code = code
    this.rpcCode = rpcCode
  }
}
export function invalid(message: string): never {
  throw new AppError("INVALID_PARAMS", message, -32602)
}
export function errorInfo(error: unknown) {
  if (!(error instanceof Error)) return { name: "Error", message: String(error), code: "SDK_REQUEST_FAILED" }
  return { name: error.name, message: error.message, code: "code" in error && typeof error.code === "string" ? error.code : "SDK_REQUEST_FAILED", ...("loginUrl" in error && typeof error.loginUrl === "string" ? { loginUrl: error.loginUrl } : {}) }
}
