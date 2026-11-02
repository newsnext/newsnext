export const readerStyles = `
:host { all: initial; }
dialog {
  --background: #f7f7f7; --text: #303030; --muted: #737373; --line: #dedede;
  box-sizing: border-box; position: fixed; inset: 0; margin: 0;
  width: 100%; height: 100%; max-width: none; max-height: none;
  padding: 0; border: 0; outline: none; overflow: auto; overscroll-behavior: contain;
  background: var(--background); color: var(--text); color-scheme: light;
  font: 19px/1.85 system-ui, sans-serif;
  text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased;
}
dialog[data-dark="true"] {
  --background: #171717; --text: #d4d4d4; --muted: #a3a3a3; --line: #363636;
  color-scheme: dark;
}
dialog::backdrop { background: transparent; }
main { box-sizing: border-box; max-width: 780px; margin: 0 auto; padding: 64px 40px 96px; }
header { margin-bottom: 2em; }
h1 { margin: .35em 0; font-size: 2em; line-height: 1.3; letter-spacing: -.025em; text-wrap: balance; }
.source, .byline { font-size: 13px; line-height: 1.6; color: var(--muted); }
.source { text-decoration: none; }
.byline { margin-top: 1em; }
article { overflow-wrap: break-word; }
p, ul, ol, blockquote, figure, pre, table { margin: 1.25em 0; }
h2, h3, h4, h5, h6 { margin: 1.6em 0 .7em; line-height: 1.4; }
h2 { font-size: 1.5em; } h3 { font-size: 1.2em; }
a { color: inherit; text-decoration-color: var(--muted); text-underline-offset: .15em; }
img { display: block; max-width: 100%; height: auto; margin: 1.5em auto; border-radius: 8px; }
figure { margin-inline: 0; } figure img { margin-block: 0; }
figcaption { margin-top: .7em; color: var(--muted); font-size: .8em; text-align: center; }
blockquote { margin-inline: 0; padding-inline-start: 1em; border-inline-start: 3px solid var(--line); color: var(--muted); }
pre { padding: 1em; border: 1px solid var(--line); border-radius: 8px; overflow: auto; }
code { font: .8em/1.6 ui-monospace, monospace; }
table { display: block; max-width: 100%; overflow: auto; border-collapse: collapse; font-size: .85em; }
th, td { padding: .5em .75em; border: 1px solid var(--line); text-align: start; }
hr { margin: 2em 0; border: 0; border-top: 1px solid var(--line); }
@media (max-width: 600px) { main { padding: 36px 24px 64px; } h1 { font-size: 1.7em; } }
`
