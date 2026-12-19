import type { HtmlExtraction } from "../../test/types"
import { fieldTransforms } from "@newsnext/sdk/source/transforms"
import { describe, expect, it } from "bun:test"
import { runtime, stripHtml, stubScriptProcessing } from "../../test/runtime"

const html = `<header><h1>Feed &amp; 新闻</h1></header><section><p class="before">Before</p><article data-id="one"><h2> Title </h2><a href="/post">Link</a><div class="body">First<br>Second</div><b>A</b><b>B</b><span class="related"><a data-id="artist">Artist</a></span></article><p class="after">After</p></section>`

describe("native HTML extraction keeps Source field options", () => {
  const options: HtmlExtraction = {
    items: "article",
    fields: {
      title: { select: [".missing", "h2"] },
      url: { select: "a", attr: "href" },
      id: { attr: "data-id" },
      feed: { select: "h1", scope: "document" },
      all: { select: "b", all: true, separator: "," },
      missing: { select: ".missing" },
      missingAll: { select: ".missing", all: true },
      before: { traverse: { type: "previous", selector: ".before" } },
      after: { traverse: { type: "next", selector: ".after" } },
      parent: { select: ".before", traverse: { type: "parent" } },
      closest: { select: ".before", traverse: { type: "closest", selector: "section" } },
      siblings: { traverse: { type: "siblings", selector: "p" }, all: true, separator: "|" },
      body: { select: ".body", brSeparator: "\n" },
      markup: { select: ".body", content: "html" },
      outer: { select: "b", content: "outerHtml" },
    },
    groups: { related: { items: ".related a", fields: { name: {}, id: { attr: "data-id" } } } },
    metadata: { fields: { title: { select: "h1" } } },
  }

  it("preserves selection, traversal, extraction modes and groups", () => {
    expect(runtime.extractHtml(html, options)).toEqual({ metadata: { title: "Feed & 新闻" }, items: [{ title: "Title", url: "/post", id: "one", feed: "Feed & 新闻", all: "A,B", missingAll: "", before: "Before", after: "After", parent: "Before", closest: "Before", siblings: "Before|After", body: "First\nSecond", markup: "First<br>Second", outer: "<b>A</b>", related: [{ name: "Artist", id: "artist" }] }] })
  })

  it.each([
    ["\n", "First\nSecond"],
    [" &amp; ", "First & Second"],
    ["<b> / </b>", "First / Second"],
  ])("preserves brSeparator %j without modifying other fields", (brSeparator, body) => {
    const config: HtmlExtraction = { items: "article", fields: { body: { select: ".body", brSeparator }, markup: { select: ".body", content: "html" } } }
    expect(runtime.extractHtml(html, config)).toEqual({ items: [{ body, markup: "First<br>Second" }] })
  })

  it.each(["article:first", "article:eq(0)", "article:has(h2)"])("retains selector %s", (items) => {
    const config: HtmlExtraction = { items, fields: { title: { select: "h2" } } }
    expect(runtime.extractHtml(html, config)).toMatchSnapshot()
  })

  it("preserves empty attributes and absent text", () => {
    const config: HtmlExtraction = { items: "article", fields: { empty: { select: "a", attr: "href" }, absent: { select: "p" }, joined: { select: "p", all: true } } }
    expect(runtime.extractHtml(`<article><a href=""></a><p> </p></article>`, config)).toEqual({ items: [{ empty: "", joined: "" }] })
  })

  it("preserves relative selectors and context on pages with SVG icons", () => {
    const page = `<header><svg viewBox="0 0 1 1"><path d="M0 0"/></svg></header><main><article data-id="one"><h2><a href="/one"><svg><path/></svg>One</a></h2><p>Body</p><div><h2><a href="/nested">Nested</a></h2></div></article><article data-id="two"><h2><a href="/two">Two</a></h2><p>Other</p></article></main>`
    const config: HtmlExtraction = { items: "main > article", fields: {
      title: { select: ">h2 a" },
      url: { select: ">h2 a", attr: "href" },
      body: { select: ">p" },
      fallback: { select: [">.missing", ">h2 a"] },
      all: { select: ">h2 a", all: true, separator: "|" },
      parent: { select: "article", traverse: { type: "parent" }, all: true, separator: "|", attr: "data-id" },
      siblings: { select: ">h2 a", traverse: { type: "siblings", selector: "article" }, all: true, separator: "|" },
    } }
    expect(runtime.extractHtml(page, config)).toEqual({ items: [{ title: "One", url: "/one", body: "Body", fallback: "One", all: "One", parent: "one|two", siblings: "Two" }, { title: "Two", url: "/two", body: "Other", fallback: "Two", all: "Two", parent: "one|two", siblings: "One" }] })
  })

  it.each([
    `<article title="a &quot; &apos; &amp; &#160;">&quot; &apos; &amp; &nbsp; ©$🌍<br><img alt="x"></article>`,
    `<article><input checked disabled="" data-x="a>b"><script>const x="/>";</script><textarea>&lt;x&gt;</textarea></article>`,
  ])("preserves HTML serialization for %j", (html) => {
    const config: HtmlExtraction = { items: "article", fields: { text: {}, html: { content: "html" }, outer: { content: "outerHtml" } } }
    expect(runtime.extractHtml(html, config)).toMatchSnapshot()
  })

  it.each([
    `<article><table><tr><td>Cell</td></tr></table></article>`,
    `<article><select><option>A</option><span>B</span></select></article>`,
    `<article><svg viewBox="0 0 1 1"><path d="M0 0"/></svg></article>`,
  ])("preserves HTML tree structure for %j", (html) => {
    const config: HtmlExtraction = { items: "article", fields: { text: {}, html: { content: "html" }, cell: { select: "table > tr > td" } } }
    expect(runtime.extractHtml(html, config)).toMatchSnapshot()
  })

  it("bounds item and entity extraction", () => {
    const result = runtime.extractHtml("<article>Item</article>".repeat(2001), { items: "article", fields: {} })
    expect(result.items).toHaveLength(2000)
    const groups = runtime.extractHtml(`<article>${"<b>Entity</b>".repeat(201)}</article>`, { items: "article", fields: {}, groups: { entities: { items: "b", fields: { name: {} } } } })
    expect(groups.items[0]?.entities).toHaveLength(200)
  })
})

it.each([
  "<p>A <strong>B</strong></p> &amp; C",
  "A<script>bad()</script><!-- hidden --><style>bad</style>B",
  "A<unclosed",
  "A<script>unclosed",
  "<SCRIPT>Case sensitive</SCRIPT>",
  "新闻🌍<br>text",
])("routes strip_html to Go for %j", (html) => {
  stubScriptProcessing()
  expect(stripHtml(html)).toBe(fieldTransforms.strip_html(html))
})
