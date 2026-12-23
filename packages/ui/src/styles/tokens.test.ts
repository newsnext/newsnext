import { dirname, resolve } from "node:path"
import { BOARD_GAP_STEPS, INSET_STEPS, SPACING } from "@newsnext/shared/theme"
import { compile } from "tailwindcss"
import { expect, it } from "bun:test"
import { inlineControlHeight } from "../lib/control-style"
import { squircleClasses } from "../lib/squircle"
import { squirclePath } from "../lib/squircle-path"

it("builds the shared grid and continuous corner utilities from the same tokens as SquircleBox", async () => {
  const compiler = await compile("@import \"./base.css\";", {
    base: import.meta.dir,
    async loadStylesheet(id, base) {
      const path = id === "tailwindcss" ? Bun.resolveSync("tailwindcss/index.css", base) : resolve(base, id.replace("@newsnext/ui/styles/", "./"))
      return { path, base: dirname(path), content: await Bun.file(path).text() }
    },
  })
  const css = compiler.build(["gap-1", "p-(--inset-panel)", "curve-inherit", ...inlineControlHeight.split(" "), ...Object.values(squircleClasses)])
  expect(SPACING).toBe(4)
  expect(css).toContain(`--spacing: ${SPACING}px;`)
  expect(css).toContain("gap: var(--spacing);")
  expect(css).toContain("padding: var(--inset-panel);")
  for (const [role, steps] of Object.entries({ ...INSET_STEPS, ...BOARD_GAP_STEPS })) {
    const group = role in INSET_STEPS ? "inset" : "gap"
    expect(css).toContain(`--${group}-${role}: calc(${steps} * var(--spacing));`)
  }
  for (const [name, utility] of Object.entries(squircleClasses)) {
    const rule = css.split(`.${utility} {`)[1]?.split("}")[0]
    expect(rule).toContain(`--curve-radius: var(--radius-${name});`)
    expect(rule).toContain("border-radius: calc(var(--curve-radius) * var(--corner-scale));")
    expect(rule).toContain("corner-shape: squircle;")
  }
  expect(css).toContain("--squircle-scale: 2;")
  expect(css).toContain("--corner-scale: var(--squircle-scale);")
  const compact = css.replace(/\s/g, "")
  expect(compact).toContain("--curve-limit:calc(var(--control-inline)/2);")
  expect(compact).toContain("--squircle-extent:min(50%,var(--curve-limit,50%),var(--curve-radius)*var(--squircle-scale));")
  expect(compact).toContain(`clip-path:${squirclePath("var(--squircle-extent)").replace(/\s/g, "")};`)
  expect(compact).toContain("and(not(corner-shape:squircle))")
  expect(compact).toContain(".clip-control:not(:focus-within,[aria-invalid=\"true\"]")
  expect(compact).toContain(":has(>[aria-invalid=\"true\"])")
  expect(compact).toContain(":not(.rounded-none,.rounded-full)")
  expect(css).toContain("corner-shape: inherit;")
  expect(css).toContain("--radius-island: calc(var(--radius-shell) + var(--inset-shell));")
  expect(css).toContain("--radius-command: calc(var(--radius-shell) + var(--inset-command));")
  for (const [parent, child] of [["shell", "panel"], ["panel", "row"], ["popup", "option"]]) {
    expect(css).toContain(`--radius-${child}: max(0px, var(--radius-${parent}) - var(--inset-${parent}));`)
  }
})
