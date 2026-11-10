import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { defineConfig } from "mygo-cli"
import packageJson from "./package.json" with { type: "json" }
import { generatedDirectory, liveDevelopment, packaged, production, verification } from "./scripts/build/build-context.ts"
import { desktopUpdates } from "./scripts/build/updates.ts"

// MyGo appends its own development suffix for `mygo dev`. Packaged builds
// select their complete runtime identity explicitly.
const identity = appEnvironment(production || (!packaged && !verification))
const staging = process.env.NEWSNEXT_DESKTOP_STAGING

export default defineConfig({
  main: "./src",
  name: identity.desktopName,
  slug: production ? "newsnext" : "newsnext-dev",
  identifier: identity.desktopIdentifier + (verification ? ".verification" : ""),
  version: packageJson.version,
  urlSchemes: [appEnvironment(production).deepLinkScheme],
  updates: staging ? undefined : desktopUpdates(production && !verification, process.env.NEWSNEXT_UPDATE_PUBLIC_KEY),
  icon: `${generatedDirectory}/icon.png`,
  devUrl: "http://127.0.0.1:3012",
  bindings: "../web/src/lib/mygo.gen.ts",
  buildCommand: "bun scripts/build/prepare-resources.ts",
  out: staging ?? (verification ? "build/verification" : liveDevelopment ? ".mygo/live" : production ? "build" : "build/development"),
  resources: [`${generatedDirectory}/resources/app`, `${generatedDirectory}/resources/bin`, `${generatedDirectory}/resources/build.json`, `${generatedDirectory}/tray.png`, `${generatedDirectory}/native`],
  i18n: { dir: "src/locales", source: "en" },
  macos: {
    minimumSystemVersion: "14.0",
    signingIdentity: staging ? undefined : process.env.NEWSNEXT_MACOS_SIGNING_IDENTITY,
    notarize: !staging && process.env.NEWSNEXT_MACOS_NOTARY_PROFILE ? { keychainProfile: process.env.NEWSNEXT_MACOS_NOTARY_PROFILE } : undefined,
  },
})
