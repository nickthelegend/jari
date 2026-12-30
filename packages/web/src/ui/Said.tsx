/** `code` (closed or cut off by Stop), **bold** and links; nothing an agent writes is ever treated as HTML. */
const inline = (s: string) =>
  s.split(/(`[^`\n]+(?:`|$)|\*\*[^*\n]+\*\*|https?:\/\/[^\s)<>"'`]+)/).map((x, i) =>
    i % 2 === 0 ? (
      x
    ) : x[0] === "`" ? (
      <code key={i}>{x.replace(/^`|`$/g, "")}</code>
    ) : x[0] === "*" ? (
      <strong key={i}>{inline(x.slice(2, -2))}</strong>
    ) : (
      <a key={i} href={x.replace(/[.,;:]$/, "")} target="_blank" rel="noreferrer noopener">
        {x}
      </a>
    ),
  );
export function Said({ text }: { text: string }) {
  return (
    <div className="j-said">
      {text.split(/(```[\s\S]*?(?:```|$))/).map((block, i) =>
        i % 2 ? (
          <pre key={i} tabIndex={0}>
            {block.replace(/^```\w*\n?|\n?```$/g, "")}
          </pre>
        ) : (
          block
            .split(/\n{2,}|\n(?=\s*[-*] )/)
            .filter((p) => p.trim())
            .map((p, j) => (/^\s*[-*] /.test(p) ? <p key={`${i}:${j}`} className="is-item">{inline(p.replace(/^\s*[-*] /, ""))}</p> : <p key={`${i}:${j}`}>{inline(p.trim().replace(/^#+ /, ""))}</p>))
        ),
      )}
    </div>
  );
}
/** What a program wrote: as it is, in one block. No bold, no links: they would be the program's. */
export const Output = ({ text }: { text: string }) => (
  <div className="j-said">
    <pre tabIndex={0}>{text}</pre>
  </div>
);
