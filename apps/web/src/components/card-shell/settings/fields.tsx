import type { PropsWithChildren } from "react"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"

export function EditableInput({ text, label, editable = false, onChange }: { text: string, label: string, editable?: boolean, onChange?: (value: string) => void }) {
  if (!editable) {
    return <Text text={text} />
  }

  return (
    <Input
      aria-label={label}
      variant="inline"
      value={text}
      onChange={(e) => {
        onChange?.(e.target.value)
      }}
      onClick={e => e.stopPropagation()}
    />
  )
}

export function EditableImage({
  src,
  alt,
  label,
  rounded = false,
  editable = false,
  onChange,
}: {
  src: string
  alt: string
  label: string
  rounded?: boolean
  editable?: boolean
  onChange?: (value: string) => void
}) {
  if (editable) {
    return <EditableInput text={src} label={label} editable onChange={onChange} />
  }

  if (!src) {
    return <Text text="" />
  }

  return (
    <Button
      type="button"
      variant="transparent"
      size="icon-xs"
      className={cn("ml-auto size-5 shrink-0 overflow-hidden bg-background/40 p-0", rounded ? "rounded-full" : "rounded-md")}
      title={src}
      onClick={() => window.open(src, "_blank")}
    >
      <ProxiedImage
        className="size-full object-cover"
        src={src}
        alt={alt}
      />
    </Button>
  )
}

interface NumberInputProps {
  label: string
  num?: number
  editable?: boolean
  max?: number
  min?: number
  onChange?: (value: number) => void
}

export function NumberInput({
  label,
  num = 0,
  editable,
  max = Infinity,
  min = -Infinity,
  onChange,
}: NumberInputProps) {
  const handleChange = (val: number) => {
    const newValue = Math.max(min, Math.min(max, val))
    onChange?.(newValue)
  }

  if (!editable) {
    return <Text text={num.toString()} />
  }

  return (
    <Input
      aria-label={label}
      type="number"
      variant="inline"
      value={num}
      onChange={e => handleChange(Number(e.target.value))}
      min={min}
      max={max}
      onClick={e => e.stopPropagation()}
    />
  )
}

export function Text({ text }: { text: string }) {
  const isLink = text.startsWith("https://") || text.startsWith("http://")
  const className = "flex h-6 w-full items-center justify-end rounded-3xl border border-transparent pl-2 font-normal leading-none select-text"
  const content = <span className="block max-w-full truncate text-left">{text}</span>
  if (isLink) {
    return (
      <a href={text} target="_blank" rel="noreferrer" title={text} className={cn(className, "hover:underline focus-visible:ring-2 focus-visible:ring-theme-400")}>
        {content}
      </a>
    )
  }
  return (
    <span className={className} title={text}>
      {content}
    </span>
  )
}

export function SelectLikeValue({ children }: PropsWithChildren) {
  return (
    <span className="flex h-6 w-full items-center justify-end rounded-3xl border border-transparent pl-2 leading-none">
      <span className="flex min-w-0 max-w-full items-center gap-2 text-left">
        {children}
      </span>
    </span>
  )
}

export function Info(props: PropsWithChildren<{
  icon?: React.ReactNode
  label: string
  className?: string
}>) {
  return (
    <div className={cn("flex min-h-6 w-full items-center justify-between gap-3 mb-1 last:mb-0", props.className)}>
      <span className="flex gap-2 items-center shrink-0 text-muted-foreground">
        {props.icon}
        <span className="font-medium text-sm leading-none">{props.label}</span>
      </span>
      <div className="flex-1 min-w-0 flex justify-end max-w-40">
        {props.children}
      </div>
    </div>
  )
}
