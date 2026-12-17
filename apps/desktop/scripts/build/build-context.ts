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
