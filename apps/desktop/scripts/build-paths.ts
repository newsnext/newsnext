import process from "node:process"

// Packaged builds must not replace the resources watched by a running development App.
export const generatedDirectory = process.env.NEWSNEXT_DESKTOP_PRODUCTION === "1"
  ? ".generated/production"
  : process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? ".generated/verification" : ".generated"
