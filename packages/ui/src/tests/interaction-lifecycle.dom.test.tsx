import { Root as PrimitiveButton } from "@newsnext/primitives/button"
import { render } from "@solidjs/web"
import { createSignal, flush, resolve, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Avatar, AvatarImage } from "../components/avatar"
import { Checkbox } from "../components/checkbox"
import { Dialog, DialogContent, DialogTitle } from "../components/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu"
import { RadioGroup, RadioGroupItem } from "../components/radio-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "../components/select"
import { Switch } from "../components/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/tabs"
import { overlayScrollbarsRef } from "../hooks/use-overlay-scrollbars"

const { initialize, destroy } = vi.hoisted(() => ({ initialize: vi.fn(), destroy: vi.fn() }))
vi.mock("../lib/overlay-scrollbars", () => ({ initOverlayScrollbars: initialize }))
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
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
  it("retains a polymorphic node for prop updates and forwards refs after a tag change", async () => {
    const [tag, setTag] = createSignal<"button" | "a">("button")
    const [label, setLabel] = createSignal("First")
    const refs: HTMLElement[] = []
    const root = mount(() => <PrimitiveButton as={tag()} ref={node => refs.push(node)} title={label()}>{label()}</PrimitiveButton>)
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
    const images: TestImage[] = []
    class TestImage {
      src = ""
      crossOrigin: string | null = null
      referrerPolicy = ""
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor() {
        images.push(this)
      }
    }
    vi.spyOn(window, "Image").mockImplementation(TestImage as unknown as typeof Image)
    const [policy, setPolicy] = createSignal<ReferrerPolicy>("no-referrer")
    const root = mount(() => <Avatar><AvatarImage src="https://example.com/icon.png" crossorigin="anonymous" referrerpolicy={policy()} /></Avatar>)
    await settle()
    expect(images).toHaveLength(1)
    expect(images[0]!.crossOrigin).toBe("anonymous")
    setPolicy("origin")
    await settle()
    expect(images).toHaveLength(2)
    expect(images[1]!.referrerPolicy).toBe("origin")
    images[0]!.onload?.()
    await settle()
    expect(root.querySelector("img")).toBeNull()
    images[1]!.onload?.()
    await settle()
    expect(root.querySelector("img")).not.toBeNull()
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
        <DialogContent style={{ "animation-name": "exit", "animation-duration": "0.08s" }}>
          <DialogTitle>Settings</DialogTitle>
          <Select open={selectOpen()} onOpenChange={setSelectOpen} options={[{ value: "one", label: "One" }]}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent style={{ "animation-name": "exit", "animation-duration": "0.08s" }} />
          </Select>
        </DialogContent>
      </Dialog>
    ))
    await settle()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    expect(selectOpen()).toBe(false)
    expect(dialogOpen()).toBe(true)
    expect(document.querySelector("[data-slot=select-content][data-closed]")).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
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
    await settle()
    expect(value()).toBe("one")
  })
  it("opens a radio menu with a computed placement without forbidden reactive work", async () => {
    const warn = vi.spyOn(console, "warn")
    const [center, setCenter] = createSignal(true)
    const root = mount(() => (
      <DropdownMenu open placement={center() ? "bottom" : "bottom-end"}>
        <DropdownMenuTrigger>Choose</DropdownMenuTrigger>
        <DropdownMenuContent>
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
  it("keeps native control and label IDs aligned when their group ID changes", async () => {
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
    const inputs = [...root.querySelectorAll("input")]
    expect(inputs).toHaveLength(3)
    setId("updated")
    await settle()
    for (const input of inputs)
      expect(input.id).toMatch(/^updated-/)
    const label = root.querySelector<HTMLElement>("[for]")!
    expect(label.getAttribute("for")).toBe(inputs[0]!.id)
    expect(inputs[0]!.getAttribute("aria-labelledby")).toBe(label.id)
    expect(warn.mock.calls.filter(args => String(args[0]).includes("STRICT_READ_UNTRACKED"))).toEqual([])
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
