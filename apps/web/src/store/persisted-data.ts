import type { PersistedUserData } from "@/lib/settings"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { atom } from "jotai"
import { actions } from "@/lib/actions"
import {
  createDefaultPersistedDeviceState,
  createDefaultPersistedSettings,
  mergePersistedUserData,
} from "@/lib/settings"
import { applicationDataAtom } from "./board"
import { persistedDeviceStateAtom, persistedSettingsAtom } from "./settings"

export const persistedUserDataAtom = atom<PersistedUserData>(get => ({
  settings: get(persistedSettingsAtom),
  ...get(applicationDataAtom),
}))

export const importPersistedUserDataAtom = atom(
  null,
  async (get, set, imported: Partial<PersistedUserData>) => {
    const data = mergePersistedUserData(get(persistedUserDataAtom), imported)
    await actions.application.replace({
      version: data.version,
      boardOrder: data.boardOrder,
      boards: data.boards,
      liveCards: data.liveCards,
      liveWidgets: data.liveWidgets,
    })
    set(persistedSettingsAtom, data.settings)
    return data
  },
)

export const clearPersistedUserDataAtom = atom(null, async (_get, set, boardName: string) => {
  const data = createInitialApplicationData({ boardName })
  const boardId = data.boardOrder[0]
  if (!boardId) throw new Error("NewsNext must keep at least one Board")
  await actions.application.replace(data)
  set(persistedSettingsAtom, createDefaultPersistedSettings())
  set(persistedDeviceStateAtom, createDefaultPersistedDeviceState(boardId))
  return data
})
