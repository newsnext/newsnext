import { ThemeSelector } from "@newsnext/ui/components/theme-selector"
import { useI18n } from "@/hooks/use-i18n"
import { handleThemeSwitch } from "@/lib/utils/swith-theme"
import { currentBoard as storeCurrentBoard, updateBoard as storeUpdateBoard } from "@/store/board"

export function ThemeFeature() {
  const i18n = useI18n()
  const board = storeCurrentBoard
  const updateBoard = storeUpdateBoard
  return (
    <>
      {!board()
        ? null
        : (
            <section aria-label={i18n.t("boardColor")} class="flex size-full items-center p-3 text-foreground" onClick={event => event.stopPropagation()}>
              <div class="size-full">
                <ThemeSelector
                  value={board()!.color}
                  onValueChange={(color) => {
                    const previousColor = board()!.color
                    handleThemeSwitch(color)
                    void updateBoard({
                      ...board()!,
                      color,
                    }).catch((error) => {
                      handleThemeSwitch(previousColor)
                      console.error("Failed to update Board color", error)
                    })
                  }}
                />
              </div>
            </section>
          )}
    </>
  )
}
