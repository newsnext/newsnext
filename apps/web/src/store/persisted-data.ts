import type { PersistedUserData } from "@/lib/settings"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { actions } from "@/lib/actions"
import { createDefaultPersistedDeviceState, createDefaultPersistedSettings, mergePersistedUserData } from "@/lib/settings"
import { applicationData } from "./board"
import { persistedSettings, setPersistedDeviceState, setPersistedSettings } from "./settings"

export const persistedUserData = (): PersistedUserData => ({ settings: persistedSettings(), ...applicationData() })
export async function importPersistedUserData(imported: Partial<PersistedUserData>) {
  const data = mergePersistedUserData(persistedUserData(), imported)
  await actions.application.replace({ version: data.version, boardOrder: data.boardOrder, boards: data.boards, liveCards: data.liveCards, liveWidgets: data.liveWidgets })
  if (!await setPersistedSettings(data.settings))
    throw new Error("Could not save settings")
  return data
}
export async function clearPersistedUserData(boardName: string) {
  const data = createInitialApplicationData({ boardName })
  const boardId = data.boardOrder[0]
  if (!boardId)
    throw new Error("NewsNext must keep at least one Board")
  await actions.application.replace(data)
  if (!await setPersistedSettings(createDefaultPersistedSettings()))
    throw new Error("Could not save settings")
  setPersistedDeviceState(createDefaultPersistedDeviceState(boardId))
  return data
}
