import process from "node:process"
import { desktopDevelopmentUrl } from "./frontend-origin.ts"

export const production = process.env.NEWSNEXT_DESKTOP_PRODUCTION === "1"
export const verification = process.env.NEWSNEXT_DESKTOP_VERIFY === "1"
export const packaged = process.env.NEWSNEXT_DESKTOP_PACKAGED === "1"
export const developmentUrl = desktopDevelopmentUrl(process.env.NEWSNEXT_DEV_WEB_URL, production)
export const liveDevelopment = packaged && !verification && !!developmentUrl

// Packaged builds must not replace the resources watched by a running development App.
export const generatedDirectory = production
  ? ".generated/production"
  : verification ? ".generated/verification" : liveDevelopment ? ".generated/live" : packaged ? ".generated/development" : ".generated"
