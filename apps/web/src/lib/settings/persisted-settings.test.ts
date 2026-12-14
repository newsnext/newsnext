import { createDefaultPersistedDeviceState, normalizePersistedDeviceState } from "@newsnext/application/settings/persisted-settings"
import { expect, it } from "bun:test"

it("keeps device-local Board selection and rejects malformed storage", () => {
  expect(normalizePersistedDeviceState({ currentBoardId: "board", version: 1 })).toEqual({ currentBoardId: "board", version: 1 })
  for (const invalid of [undefined, null, [], { version: 99 }, { currentBoardId: 42, version: 1 }])
    expect(normalizePersistedDeviceState(invalid)).toEqual(createDefaultPersistedDeviceState())
})
