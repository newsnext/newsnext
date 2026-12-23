/** @jest-environment happy-dom */
import { Button as PrimitiveButton } from "@ui-sdk/solid/button"
import { render } from "@solidjs/web"
import { createSignal, flush, resolve, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "bun:test"
import { Avatar, AvatarFallback, AvatarImage } from "../components/avatar"
import { Checkbox } from "../components/checkbox"
import { CommandDialogContent, CommandGroup, CommandItem, CommandPanel, CommandPreview, createCommandSelection } from "../components/command"
import { Dialog, DialogContent, DialogTitle } from "../components/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../components/dropdown-menu"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../components/hover-card"
import { RadioGroup, RadioGroupItem } from "../components/radio-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "../components/select"
import { Switch } from "../components/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/tabs"
import { ThemeSelector } from "../components/theme-selector"
import { overlayScrollbarsRef } from "../hooks/use-overlay-scrollbars"

const { initialize, destroy } = vi.hoisted(() => ({ initialize: vi.fn(), destroy: vi.fn() }))
vi.mock("../lib/overlay-scrollbars", () => ({ initOverlayScrollbars: initialize }))
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
  await Promise.resolve()
}
function mount(view: Parameters<typeof render>[0], owner = document) {
  const root = owner.createElement("div")
  owner.body.append(root)
  disposers.push(render(view, root))
  return root
}
describe("shared interaction lifecycle", () => {
  it("keeps popup and dialog elevation outside the fallback clip", async () => {
    mount(() => (
      <Dialog open>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DropdownMenu open>
            <DropdownMenuTrigger>Choose</DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem>One</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </DialogContent>
      </Dialog>
    ))
    await settle()
    for (const [role, layer, material] of [["dialog", "dialog-elevation", "dialog-surface"], ["menu", "popup-elevation", "popup-highlight"]] as const) {
      const outer = document.querySelector<HTMLElement>(`[role=${role}]`)!
      expect(outer.classList.contains(layer)).toBe(true)
      expect(outer.classList.contains("clip-squircle")).toBe(false)
      const inner = outer.querySelector<HTMLElement>(`.${material}`)!
      expect(inner.classList.contains("clip-squircle")).toBe(true)
    }
    const viewport = document.querySelector("[data-slot=popup-viewport]")!
    expect(viewport.classList.contains("overflow-y-auto")).toBe(true)
    expect(viewport.querySelector("[role=menuitem]")?.textContent).toBe("One")
  })

  it("runs a command without a preview or footer", async () => {
    const run = vi.fn()
    mount(() => (
      <Dialog open>
        <CommandDialogContent title="Actions">
          <CommandPanel label="Find an action">
            <CommandItem value="print" onSelect={run}>Print</CommandItem>
          </CommandPanel>
        </CommandDialogContent>
      </Dialog>
    ))
    await settle()
    const dialog = document.querySelector("[role=dialog]")!
    expect(dialog.classList.contains("curve-command")).toBe(true)
    expect(dialog.firstElementChild!.hasAttribute("data-squircle")).toBe(false)
    expect(dialog.querySelector(".dialog-surface")!.classList.contains("clip-squircle")).toBe(true)
    expect(document.querySelector("[data-slot=command-preview]")).toBeNull()
    expect(run).not.toHaveBeenCalled()
    document.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    await settle()
    expect(run).toHaveBeenCalledOnce()
  })

  it("keeps command preview and footer in sync through navigation and filtering", async () => {
    const { selected, track } = createCommandSelection<string>()
    mount(() => (
      <Dialog open>
        <CommandDialogContent title="Files">
          <CommandPanel label="Find a file" empty="No files" footer={<button disabled={!selected()}>Open</button>}>
            <CommandGroup heading="Recent">
              <CommandItem value="notes" onHighlightChange={track("Notes")}>Notes</CommandItem>
              <CommandItem value="report" onHighlightChange={track("Report")}>Report</CommandItem>
            </CommandGroup>
          </CommandPanel>
          <CommandPreview label="File">{selected()}</CommandPreview>
        </CommandDialogContent>
      </Dialog>
    ))
    await settle()
    const preview = document.querySelector("[data-slot=command-preview]")!
    const input = document.querySelector("input")!
    const open = document.querySelector<HTMLButtonElement>("[role=dialog] button")!
    expect(preview.textContent).toBe("Notes")
    expect(open.disabled).toBe(false)
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    await settle()
    expect(preview.textContent).toBe("Report")
    input.value = "Missing"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(preview.textContent).toBe("")
    expect(open.disabled).toBe(true)
  })

  it("cancels pending hover opens when their trigger becomes disabled", async () => {
    vi.useFakeTimers()
    const [disabled, setDisabled] = createSignal(false)
    const root = mount(() => (
      <HoverCard delay={100} disabled={disabled()}>
        <HoverCardTrigger href="#item">Item</HoverCardTrigger>
        <HoverCardContent>Preview</HoverCardContent>
      </HoverCard>
    ))
    await settle()
    root.querySelector("a")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    setDisabled(true)
    await settle()
    await vi.advanceTimersByTimeAsync(150)
    await settle()
    expect(document.querySelector("[data-slot=hover-card-content][data-open]")).toBeNull()
  })
  it("ignores an old exit animation's completion after its preview reopens", async () => {
    const [open, setOpen] = createSignal(true)
    mount(() => (
      <HoverCard open={open()} onOpenChange={setOpen}>
        <HoverCardTrigger href="#item">Item</HoverCardTrigger>
        <HoverCardContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>Preview</HoverCardContent>
      </HoverCard>
    ))
    await settle()
    const content = document.querySelector<HTMLElement>("[data-slot=hover-card-content]")!
    let finishAnimation: () => void = () => undefined
    const finished = new Promise<void>((resolve) => {
      finishAnimation = resolve
    })
    vi.spyOn(content, "getAnimations").mockReturnValue([{
      playState: "running",
      transitionProperty: "opacity",
      effect: { getComputedTiming: () => ({ iterations: 1 }) },
      finished,
    } as unknown as Animation])
    setOpen(false)
    await settle()
    setOpen(true)
    await settle()
    finishAnimation()
    await settle()
    expect(document.querySelector("[data-slot=hover-card-content][data-open]")).toBe(content)
    expect(content.hasAttribute("inert")).toBe(false)
    expect(content.style.pointerEvents).not.toBe("none")
  })
  it("respects prevented menu close focus restoration", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const root = mount(() => (
      <DropdownMenu open={open()} onOpenChange={setOpen}>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent finalFocus="none">
          <DropdownMenuItem>Item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ))
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    const focus = vi.spyOn(root.querySelector("button")!, "focus")
    setOpen(false)
    await settle()
    await vi.advanceTimersByTimeAsync(100)
    expect(focus).not.toHaveBeenCalled()
  })
  it("does not steal focus after a closed select's exit finishes", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const root = mount(() => (
      <>
        <input aria-label="Next field" />
        <Select open={open()} onOpenChange={setOpen} options={[{ value: "one", label: "One" }]}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }} />
        </Select>
      </>
    ))
    await settle()
    setOpen(false)
    await settle()
    const next = root.querySelector("input")!
    next.focus()
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(document.activeElement).toBe(next)
  })
  it.each(["dialog", "menu", "select"] as const)("cancels stale close focus restoration after reopening a %s", async (surface) => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const restore = vi.fn()
    mount(() => (
      <>
        <button>External opener</button>
        {surface === "dialog"
          ? (
              <Dialog open={open()} onOpenChange={setOpen}>
                <DialogContent finalFocus={restore}>
                  <DialogTitle>Details</DialogTitle>
                  <input />
                </DialogContent>
              </Dialog>
            )
          : surface === "menu"
            ? (
                <DropdownMenu open={open()} onOpenChange={setOpen}>
                  <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
                  <DropdownMenuContent finalFocus={restore}><DropdownMenuItem>Item</DropdownMenuItem></DropdownMenuContent>
                </DropdownMenu>
              )
            : (
                <Select open={open()} onOpenChange={setOpen} options={[{ value: "one", label: "One" }]}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent />
                </Select>
              )}
      </>
    ))
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    setOpen(false)
    await settle()
    restore.mockClear()
    setOpen(true)
    await settle()
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(restore).not.toHaveBeenCalled()
    expect(open()).toBe(true)
  })
  it("cancels every pending hover open after pointer and focus leave the trigger", async () => {
    vi.useFakeTimers()
    const root = mount(() => (
      <HoverCard delay={100} closeDelay={0}>
        <HoverCardTrigger href="#item">Item</HoverCardTrigger>
        <HoverCardContent>Preview</HoverCardContent>
      </HoverCard>
    ))
    await settle()
    const trigger = root.querySelector("a")!
    trigger.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    trigger.dispatchEvent(new FocusEvent("focus"))
    trigger.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
    trigger.dispatchEvent(new FocusEvent("blur"))
    await vi.advanceTimersByTimeAsync(150)
    await settle()
    expect(document.querySelector("[data-slot=hover-card-content]")).toBeNull()
  })
  it("closes hover previews when the window loses focus", async () => {
    vi.useFakeTimers()
    const root = mount(() => (
      <HoverCard delay={0} closeDelay={0}>
        <HoverCardTrigger href="#item">Item</HoverCardTrigger>
        <HoverCardContent>Preview</HoverCardContent>
      </HoverCard>
    ))
    await settle()
    root.querySelector("a")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(document.querySelector("[data-slot=hover-card-content][data-open]")).not.toBeNull()
    window.dispatchEvent(new Event("blur"))
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(document.querySelector("[data-slot=hover-card-content][data-open]")).toBeNull()
  })
  it("releases pointer interception while a dialog and its backdrop finish exiting", async () => {
    const [open, setOpen] = createSignal(true)
    mount(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>
          <DialogTitle>Details</DialogTitle>
        </DialogContent>
      </Dialog>
    ))
    await settle()
    const content = document.querySelector<HTMLElement>("[data-slot=dialog-content]")!
    const overlay = document.querySelector<HTMLElement>("[data-slot=dialog-backdrop]")!
    setOpen(false)
    await settle()
    expect(content.hasAttribute("data-open")).toBe(false)
    expect(overlay.hasAttribute("data-open")).toBe(false)
    expect(document.body.style.pointerEvents).not.toBe("none")
  })
  it("retires closed floating content even when an animation completion promise never settles", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    mount(() => (
      <HoverCard open={open()} onOpenChange={setOpen}>
        <HoverCardTrigger href="#item">Item</HoverCardTrigger>
        <HoverCardContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>Preview</HoverCardContent>
      </HoverCard>
    ))
    await settle()
    const content = document.querySelector<HTMLElement>("[data-slot=hover-card-content]")!
    vi.spyOn(content, "getAnimations").mockReturnValue([{
      playState: "running",
      transitionProperty: "opacity",
      effect: { getComputedTiming: () => ({ iterations: 1 }) },
      finished: new Promise(() => {}),
    } as unknown as Animation])
    setOpen(false)
    await settle()
    await vi.advanceTimersByTimeAsync(1100)
    await settle()
    expect(content.isConnected).toBe(false)
  })
  it("cancels a pending submenu open when its parent closes before the hover delay expires", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const changed = vi.fn()
    mount(() => (
      <DropdownMenu open={open()} onOpenChange={setOpen}>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent style={{ "transition-property": "opacity", "transition-duration": "0.3s" }}>
          <DropdownMenuSub onOpenChange={changed}>
            <DropdownMenuSubTrigger>Submenu</DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuItem>Nested item</DropdownMenuItem></DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    ))
    await settle()
    document.querySelector<HTMLElement>("[role=menuitem][aria-haspopup=menu]")!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: 10, clientY: 10 }))
    setOpen(false)
    await settle()
    await vi.advanceTimersByTimeAsync(150)
    await settle()
    expect(changed).not.toHaveBeenCalledWith(true)
    expect(document.querySelector("[role=menu][data-open]")).toBeNull()
  })
  it("closes one submenu without mounting its unopened siblings", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const [subOpen, setSubOpen] = createSignal(true)
    mount(() => (
      <DropdownMenu open={open()} onOpenChange={setOpen}>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>
          <DropdownMenuSub open={subOpen()} onOpenChange={setSubOpen}>
            <DropdownMenuSubTrigger>Submenu</DropdownMenuSubTrigger>
            <DropdownMenuSubContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>
              <DropdownMenuItem>Nested item</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Unopened submenu</DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuItem>Hidden item</DropdownMenuItem></DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    ))
    await settle()
    const submenu = [...document.querySelectorAll<HTMLElement>("[role=menu]")].find(menu => menu.textContent === "Nested item")!
    expect(submenu).not.toBeNull()
    setSubOpen(false)
    await settle()
    expect(submenu.hasAttribute("data-open")).toBe(false)
    expect(document.body.textContent).not.toContain("Hidden item")
    await vi.advanceTimersByTimeAsync(150)
    await settle()
    expect(submenu.isConnected).toBe(false)
    setOpen(false)
    await settle()
    expect(submenu.isConnected).toBe(false)
  })
  it("closes the previous hover preview when moving onto adjacent items", async () => {
    const root = mount(() => (
      <>
        {[0, 1, 2].map(index => (
          <HoverCard delay={0} closeDelay={0}>
            <HoverCardTrigger href="#preview" data-preview-trigger={index}>{`Item ${index}`}</HoverCardTrigger>
            <HoverCardContent>{`Preview ${index}`}</HoverCardContent>
          </HoverCard>
        ))}
      </>
    ))
    await settle()
    const triggers = [...root.querySelectorAll<HTMLElement>("[data-preview-trigger]")]
    for (const [index, trigger] of triggers.entries())
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(300, index * 60, 100, 40))

    for (const [index, trigger] of triggers.entries()) {
      const pointer = { bubbles: true, pointerType: "mouse", clientX: 320, clientY: index * 60 + 20 }
      triggers[index - 1]?.dispatchEvent(new PointerEvent("pointerleave", { ...pointer, relatedTarget: trigger }))
      trigger.dispatchEvent(new PointerEvent("pointermove", pointer))
      trigger.dispatchEvent(new PointerEvent("pointerenter", pointer))
      await vi.waitFor(() => {
        expect(document.querySelectorAll("[data-slot=hover-card-content]")).toHaveLength(1)
        expect(document.querySelectorAll("[data-slot=hover-card-content][data-open]")).toHaveLength(1)
        expect(document.querySelector("[data-slot=hover-card-content][data-open]")?.textContent).toBe(`Preview ${index}`)
      })
      const content = document.querySelector<HTMLElement>("[data-slot=hover-card-content][data-open]")!
      vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 60, 296, 300))
    }
    triggers.at(-1)?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", clientX: 700, clientY: 500, relatedTarget: document.body }))
    document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: 700, clientY: 500 }))
    await vi.waitFor(() => expect(document.querySelector("[data-slot=hover-card-content]")).toBeNull())
  })
  it("retains a polymorphic node for prop updates and forwards refs after a tag change", async () => {
    const [tag, setTag] = createSignal<"button" | "a">("button")
    const [label, setLabel] = createSignal("First")
    const refs: HTMLElement[] = []
    const root = mount(() => <PrimitiveButton render={props => tag() === "button" ? <button {...props} /> : <a {...props} />} ref={node => refs.push(node)} title={label()}>{label()}</PrimitiveButton>)
    await settle()
    const button = root.querySelector("button")!
    expect(refs.at(-1)).toBe(button)
    button.focus()
    setLabel("Updated")
    await settle()
    expect(root.querySelector("button")).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(button.title).toBe("Updated")
    expect(button.textContent).toBe("Updated")
    setTag("a")
    await settle()
    const anchor = root.querySelector("a")!
    expect(anchor).not.toBeNull()
    expect(refs.at(-1)).toBe(anchor)
    expect(anchor.title).toBe("Updated")
    expect(root.querySelector("button")).toBeNull()
  })
  it("reloads an image when its request policy changes and ignores the old load", async () => {
    const [policy, setPolicy] = createSignal<"no-referrer" | "origin">("no-referrer")
    const root = mount(() => (
      <Avatar>
        <AvatarImage src="https://example.com/icon.png" crossorigin="anonymous" referrerpolicy={policy()} />
        <AvatarFallback>Icon fallback</AvatarFallback>
      </Avatar>
    ))
    await settle()
    const first = root.querySelector("img")!
    expect(first.getAttribute("crossorigin")).toBe("anonymous")
    expect(first.getAttribute("referrerpolicy")).toBe("no-referrer")
    setPolicy("origin")
    await settle()
    const second = root.querySelector("img")!
    expect(second).not.toBe(first)
    expect(second.getAttribute("referrerpolicy")).toBe("origin")
    first.dispatchEvent(new Event("load"))
    await settle()
    expect(root.querySelector("[data-slot=avatar]")?.getAttribute("data-loading-status")).not.toBe("loaded")
    expect(root.textContent).toBe("Icon fallback")
    second.dispatchEvent(new Event("load"))
    await settle()
    expect(root.querySelector("[data-slot=avatar]")?.getAttribute("data-loading-status")).toBe("loaded")
    expect(root.textContent).toBe("")
  })
  it("associates late tab panels and removes their IDs when disposed", async () => {
    const [visible, setVisible] = createSignal(false)
    const [id, setId] = createSignal("initial")
    mount(() => (
      <Tabs defaultValue="one">
        <TabsList><TabsTrigger id={`${id()}-trigger`} value="one">One</TabsTrigger></TabsList>
        <Show when={visible()}><TabsContent id={`${id()}-panel`} value="one">Panel</TabsContent></Show>
      </Tabs>
    ))
    await settle()
    const tab = document.querySelector<HTMLElement>("[role=tab]")!
    setVisible(true)
    await settle()
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!
    expect(tab.getAttribute("aria-controls")).toBe(panel.id)
    expect(panel.getAttribute("aria-labelledby")).toBe(tab.id)
    setId("updated")
    await settle()
    expect(tab.getAttribute("aria-controls")).toBe("updated-panel")
    expect(panel.getAttribute("aria-labelledby")).toBe("updated-trigger")
    setVisible(false)
    await settle()
    expect(tab.getAttribute("aria-controls")).toBeNull()
  })
  it("lets Escape dismiss a dialog from its focused required tab", async () => {
    const [open, setOpen] = createSignal(true)
    mount(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <Tabs defaultValue="general">
            <TabsList>
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="appearance">Appearance</TabsTrigger>
            </TabsList>
            <TabsContent value="general">Preferences</TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    ))
    await settle()
    const tab = document.querySelector<HTMLElement>("[role=tab][data-selected]")!
    tab.focus()
    tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    tab.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    expect(open()).toBe(false)
  })
  it("lets Escape reach the dialog while its closed select is still exiting", async () => {
    const [dialogOpen, setDialogOpen] = createSignal(true)
    const [selectOpen, setSelectOpen] = createSignal(true)
    mount(() => (
      <Dialog open={dialogOpen()} onOpenChange={setDialogOpen}>
        <DialogContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }}>
          <DialogTitle>Settings</DialogTitle>
          <Select open={selectOpen()} onOpenChange={setSelectOpen} options={[{ value: "one", label: "One" }]}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent style={{ "transition-property": "opacity", "transition-duration": "0.08s" }} />
          </Select>
        </DialogContent>
      </Dialog>
    ))
    await settle()
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    expect(selectOpen()).toBe(false)
    expect(dialogOpen()).toBe(true)
    expect(document.querySelector("[data-slot=select-content][data-closed]")).not.toBeNull()
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    expect(dialogOpen()).toBe(false)
  })
  it("does not select an option on the stationary pointer release that opens a select", async () => {
    const [value, setValue] = createSignal("two")
    const root = mount(() => (
      <Select options={[{ value: "one", label: "One" }, { value: "two", label: "Two" }]} value={value()} onValueChange={setValue}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent />
      </Select>
    ))
    await settle()
    const pointer = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, clientX: 20, clientY: 20 }
    const trigger = root.querySelector("button")!
    trigger.dispatchEvent(new PointerEvent("pointerdown", pointer))
    await settle()
    const option = document.querySelector<HTMLElement>("[data-slot=select-item]")!
    expect(option).not.toBeNull()
    option.dispatchEvent(new PointerEvent("pointerup", pointer))
    await settle()
    expect(value()).toBe("two")
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    option.dispatchEvent(new PointerEvent("pointerdown", pointer))
    option.dispatchEvent(new PointerEvent("pointerup", pointer))
    option.click()
    await settle()
    expect(value()).toBe("one")
  })
  it("opens a radio menu with a computed placement without forbidden reactive work", async () => {
    const warn = vi.spyOn(console, "warn")
    const [center, setCenter] = createSignal(true)
    const root = mount(() => (
      <DropdownMenu open>
        <DropdownMenuTrigger>Choose</DropdownMenuTrigger>
        <DropdownMenuContent align={center() ? "center" : "end"}>
          <DropdownMenuRadioGroup value="one"><DropdownMenuRadioItem value="one">One</DropdownMenuRadioItem></DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ))
    await settle()
    expect(document.querySelector("[role=menuitemradio]")?.textContent).toBe("One")
    setCenter(false)
    await settle()
    expect(root.querySelector("button")?.getAttribute("aria-expanded")).toBe("true")
    expect(warn.mock.calls.filter(args => /STRICT_READ_UNTRACKED|PRIMITIVE_IN_FORBIDDEN_SCOPE/.test(String(args[0])))).toEqual([])
  })
  it("restores an external opener when a controlled dialog has no DialogTrigger", async () => {
    const [open, setOpen] = createSignal(false)
    const root = mount(() => (
      <>
        <button onClick={() => setOpen(true)}>External opener</button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Details</DialogTitle>
            <input />
          </DialogContent>
        </Dialog>
      </>
    ))
    await settle()
    const opener = root.querySelector("button")!
    opener.focus()
    opener.click()
    await settle()
    expect(document.querySelector("[role=dialog]")).not.toBeNull()
    setOpen(false)
    await settle()
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
  })
  it("keeps accessible controls mounted when their group and control IDs change", async () => {
    const warn = vi.spyOn(console, "warn")
    const [id, setId] = createSignal("original")
    const root = mount(() => (
      <>
        <RadioGroup id={`${id()}-radio`} value="one" variant="segmented">
          <RadioGroupItem value="one">One</RadioGroupItem>
        </RadioGroup>
        <Switch id={`${id()}-switch`} />
        <Checkbox id={`${id()}-checkbox`} />
      </>
    ))
    await settle()
    const radio = root.querySelector("[role=\"radio\"]")!
    const toggle = root.querySelector("[role=\"switch\"]")!
    const checkbox = root.querySelector("[role=\"checkbox\"]")!
    setId("updated")
    await settle()
    expect(root.querySelector("#updated-radio [role=radio]")).toBe(radio)
    expect(root.querySelector("#updated-switch")).toBe(toggle)
    expect(root.querySelector("#updated-checkbox")).toBe(checkbox)
    expect(radio.textContent).toBe("One")
    expect(radio.getAttribute("aria-checked")).toBe("true")
    expect(warn.mock.calls.filter(args => String(args[0]).includes("STRICT_READ_UNTRACKED"))).toEqual([])
  })
  it("locates the theme marker from the selected radio control", async () => {
    const root = mount(() => <ThemeSelector value="blue" onValueChange={() => {}} />)
    await settle()
    expect(root.querySelector("[role=\"radio\"][data-color=\"blue\"]")?.getAttribute("aria-checked")).toBe("true")
    expect(root.querySelector("[aria-hidden=true][data-ready]")).not.toBeNull()
  })
  it("interrupts the theme marker animation when the selection changes again", async () => {
    const [color, setColor] = createSignal<"blue" | "green" | "red">("blue")
    const root = mount(() => <ThemeSelector value={color()} onValueChange={() => {}} />)
    await settle()
    const marker = root.querySelector<HTMLElement>("[data-ready]")!
    // Bun and happy-dom have separate EventTarget constructors. Motion checks instanceof before animating a node.
    vi.stubGlobal("EventTarget", Node)
    const cancel = vi.fn()
    const animate = vi.fn(() => ({ cancel, commitStyles: vi.fn(), playState: "running" }))
    Object.defineProperty(marker, "animate", { value: animate })
    const green = root.querySelector<HTMLElement>("[data-color=green]")!
    green.style.setProperty("--color-theme-500", "green")
    setColor("green")
    await settle()
    expect(animate).toHaveBeenCalledWith(expect.objectContaining({ backgroundColor: expect.arrayContaining(["green"]) }), expect.anything())
    setColor("red")
    await settle()
    expect(cancel).toHaveBeenCalled()
  })
  it("initializes delayed scroll regions and disposes their custom scrollbars", async () => {
    initialize.mockReset().mockReturnValue(destroy)
    destroy.mockReset()
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(90)
    const [open, setOpen] = createSignal(false)
    const root = mount(() => <Show when={open()}><section ref={overlayScrollbarsRef()} /></Show>, document.implementation.createHTMLDocument())
    await settle()
    expect(initialize).not.toHaveBeenCalled()
    setOpen(true)
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledWith(root.querySelector("section")))
    setOpen(false)
    await settle()
    expect(destroy).toHaveBeenCalledOnce()
  })
})
