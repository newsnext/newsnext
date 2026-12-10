import process from "node:process"

export const mode = process.env.NEWSNEXT_DESKTOP_MODE ?? "native"
if (!["native", "development", "verification", "production"].includes(mode)) throw new Error(`Unknown desktop build mode: ${mode}`)
export const production = mode === "production"
export const verification = mode === "verification"
export const packaged = mode !== "native"

// Packaged builds must not replace the resources watched by a running development App.
export const generatedDirectory = production
  ? ".generated/production"
  : verification ? ".generated/verification" : packaged ? ".generated/development" : ".generated/dev"

// The MyGo tag removes the WebView2 loader from Windows binaries.
export function mygoBuildEnvironment(): NodeJS.ProcessEnv {
  if (process.platform !== "win32") return process.env
  const flags = process.env.GOFLAGS ?? ""
  const tags = /(?:^|\s)-tags=([^\s]+)/.exec(flags)
  const GOFLAGS = tags
    ? flags.replace(tags[0], `${tags[0]},mygo_nowebview`)
    : `${flags} -tags=mygo_nowebview`.trim()
  return { ...process.env, GOFLAGS }
}
