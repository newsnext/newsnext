import { expect, it } from "bun:test"
import { macOSSigning } from "./macos-signing"

const development = "A".repeat(40)
const distribution = "B".repeat(40)
const other = "C".repeat(40)
const identities = `  1) ${development} "Apple Development: Example (TEAM)"
  2) ${distribution} "Developer ID Application: Example (TEAM)"
  3) ${"D".repeat(40)} "Developer ID Installer: Example (TEAM)"
     3 valid identities found`

it("only notarizes production packages, even with release settings in the environment", () => {
  const env = { NEWSNEXT_MACOS_SIGNING_IDENTITY: distribution, NEWSNEXT_MACOS_NOTARY_PROFILE: "custom" }
  expect(macOSSigning(identities, true, {})).toEqual({ identity: distribution, notaryProfile: "newsnext" })
  expect(macOSSigning(identities, true, env)).toEqual({ identity: distribution, notaryProfile: "custom" })
  expect(macOSSigning(identities, false, env)).toEqual({ identity: development })
})

it("requires the correct certificate class even with an explicit override", () => {
  expect(() => macOSSigning("", true, {})).toThrow("Developer ID Application")
  expect(() => macOSSigning(identities, true, { NEWSNEXT_MACOS_SIGNING_IDENTITY: development })).toThrow("Developer ID Application")
  expect(() => macOSSigning(identities, false, { NEWSNEXT_MACOS_DEVELOPMENT_SIGNING_IDENTITY: distribution })).toThrow("Apple Development")
})

it("requires a fingerprint when multiple identities match", () => {
  const multiple = `${identities}\n  4) ${other} "Developer ID Application: Other (TEAM2)"`
  expect(() => macOSSigning(multiple, true, {})).toThrow("NEWSNEXT_MACOS_SIGNING_IDENTITY")
  expect(macOSSigning(multiple, true, { NEWSNEXT_MACOS_SIGNING_IDENTITY: other.toLowerCase() }).identity).toBe(other)
})
