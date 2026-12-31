/** How an agent reads a web page: like the plain patterns it used before, but a page made to be slow can't hold the server up. */
import { describe, expect, it } from "vitest";
import { decodeEntities, htmlToText } from "../../src/page.js";

/** The same reading, written as patterns only. It is easy to check, but it takes minutes for 2 MB of unfinished tags. */
function byPatterns(html: string) {
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|aside)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/i, " ");
  const links = [...cleaned.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    text: decodeEntities(m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()),
    url: decodeEntities(m[1]),
  }));
  const text = decodeEntities(cleaned.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return { title: t ? decodeEntities(t[1].replace(/\s+/g, " ").trim()) : "", text, links };
}

const PIECES = [
  "<p>", "</p>", "<br>", "<BR/>", "<div class=\"a\">", "</DIV>", "<li>", "</li>", "<h2>", "</h2>", "<b>", "</b>", "<!-- note -->", "<!--", "-->",
  "<script>if (a<b) x()</script>", "<SCRIPT src=x>", "</script>", "<style>p{}</style>", "<svg><path/></svg>", "<nav><a href=\"/menu\">Menu</a></nav>", "<nav>", "</nav>",
  "<head><title>T &amp; U</title></head>", "<title>Second</title>", "<title>", "<header>", "</header>", "<a href=\"/one\">One</a>", "<A class='x' HREF = '/two?a=1&amp;b=2'>Two <i>times</i></A>",
  "<a name=\"top\">", "</a>", "&lt;tag&gt;", "&#39;", "&nope;", "words and more", " İstanbul ", "\n\n", "\t ", "5 < 6", "a > b",
];

describe("reading a web page", () => {
  it("reads 20,000 random pages as the plain patterns do", () => {
    let seed = 20261231;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20_000; i++) {
      const html = Array.from({ length: 1 + next(14) }, () => PIECES[next(PIECES.length)]).join("");
      const [now, then] = [htmlToText(html), byPatterns(html)];
      if (JSON.stringify(now) !== JSON.stringify(then)) expect(now, html).toEqual(then);
    }
  });

  it("takes a link's own address, whatever else its tag holds", () => {
    const url = (tag: string) => htmlToText(`${tag}x</a>`).links[0]?.url;
    expect(url('<a data-href="/wrong" href="/right">')).toBe("/right");
    expect(url('<a href="/right" data-href="/wrong">')).toBe("/right");
    expect(url('<a data-href="/wrong">')).toBe(undefined);
  });

  for (const part of ["<!--", "<title", "<title>a", "<script ", "<nav ", "<head", "<a ", '<a href="x">', "<a href", "<br", "<", "<a href=\"x\"><", "&a", "\n "])
    it(`isn't held up by 2 MB of ${JSON.stringify(part)}`, () => {
      const html = part.repeat(Math.floor(2_000_000 / part.length));
      const from = performance.now();
      htmlToText(html);
      const ms = performance.now() - from;
      expect(ms).toBeLessThan(5_000);
    });
});
