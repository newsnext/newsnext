import type { JSX } from "@solidjs/web"
import type { Token, Tokens } from "marked"
import { dynamic } from "@solidjs/web"
import { decodeHTML } from "entities"
import { marked } from "marked"
import { createMemo, For, untrack } from "solid-js"
import { tv } from "tailwind-variants"
import { cn } from "../lib/utils"
import { ProxiedImage } from "./proxied-image"

export interface MarkdownProps {
  class?: string
  markdown: string
}
function url(value: string): string | undefined {
  const decoded = decodeHTML(value)
  const normalized = Array.from(decoded).filter(char => char.charCodeAt(0) > 32).join("")
  return !/^[a-z][a-z\d+.-]*:/i.test(normalized) || /^(?:https?:|mailto:)/i.test(normalized) ? decoded : undefined
}
function TokenList(props: {
  tokens: Token[]
}) {
  return <For each={props.tokens}>{token => <MarkdownToken token={token} />}</For>
}
function MarkdownToken(props: {
  token: Token
}): JSX.Element {
  const token = untrack(() => props.token)
  switch (token.type) {
    case "space":
    case "html":
    case "def": return null
    case "text":
    case "escape": return "tokens" in token && token.tokens ? <TokenList tokens={token.tokens} /> : decodeHTML(token.text)
    case "paragraph": return <p><TokenList tokens={(token as Tokens.Paragraph).tokens} /></p>
    case "heading": {
      const heading = token as Tokens.Heading
      const Heading = dynamic(() => `h${Math.max(1, Math.min(6, heading.depth))}` as "h1", { static: true })
      return <Heading><TokenList tokens={heading.tokens} /></Heading>
    }
    case "strong": return <strong><TokenList tokens={(token as Tokens.Strong).tokens} /></strong>
    case "em": return <em><TokenList tokens={(token as Tokens.Em).tokens} /></em>
    case "del": return <del><TokenList tokens={(token as Tokens.Del).tokens} /></del>
    case "br": return <br />
    case "hr": return <hr />
    case "codespan": return <code>{token.text}</code>
    case "code": return <pre><code class={(token as Tokens.Code).lang ? `language-${(token as Tokens.Code).lang}` : undefined}>{token.text}</code></pre>
    case "link": {
      const link = token as Tokens.Link
      return <a href={url(link.href)} title={link.title ?? undefined}><TokenList tokens={link.tokens} /></a>
    }
    case "image": {
      const image = token as Tokens.Image
      const src = url(image.href)
      return src ? <ProxiedImage src={src} alt={decodeHTML(image.text)} title={image.title ?? undefined} /> : decodeHTML(image.text)
    }
    case "blockquote": return <blockquote><TokenList tokens={(token as Tokens.Blockquote).tokens} /></blockquote>
    case "list": {
      const list = token as Tokens.List
      const List = dynamic(() => list.ordered ? "ol" : "ul", { static: true })
      return (
        <List start={list.ordered ? list.start || 1 : undefined}>
          <For each={list.items}>
            {item => (
              <li>
                {item.task && <input type="checkbox" checked={item.checked} disabled />}
                <TokenList tokens={item.tokens} />
              </li>
            )}
          </For>
        </List>
      )
    }
    case "table": {
      const table = token as Tokens.Table
      return (
        <table>
          <thead><tr><For each={table.header}>{cell => <th style={{ "text-align": cell.align ?? undefined }}><TokenList tokens={cell.tokens} /></th>}</For></tr></thead>
          <tbody><For each={table.rows}>{row => <tr><For each={row}>{cell => <td style={{ "text-align": cell.align ?? undefined }}><TokenList tokens={cell.tokens} /></td>}</For></tr>}</For></tbody>
        </table>
      )
    }
    default: return "text" in token ? String(token.text) : null
  }
}
const styles = tv({ base: "wrap-break-word [&_p]:mb-4 [&_p:last-child]:mb-0 [&_a]:underline [&_a]:underline-offset-3 [&_a:focus-visible]:rounded-sm [&_a:focus-visible]:ring-2 [&_a:focus-visible]:ring-theme-400 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6 [&_li]:my-1 [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono [&_table]:block [&_table]:overflow-x-auto [&_th]:border [&_th]:p-2 [&_td]:border [&_td]:p-2 [&_img]:max-w-full [&_h1]:text-2xl [&_h2]:text-xl [&_h3]:text-lg [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h1]:my-4 [&_h2]:my-4 [&_h3]:my-3" })
export function Markdown(props: MarkdownProps) {
  const tokens = createMemo(() => marked.lexer(props.markdown, { gfm: true }))
  return <div class={styles({ class: cn(props.class) })}><TokenList tokens={tokens()} /></div>
}
