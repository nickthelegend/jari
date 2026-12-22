/** node shoot.mjs <folder with list.json and server.json> <out>. server.json is what the owner's real server said, saved: this runner can't reach it. */
import { chromium } from "playwright";
import { existsSync, readFileSync } from "node:fs";
const [, , dir, out] = process.argv;
const list = JSON.parse(readFileSync(`${dir}/list.json`, "utf8"));
const server = existsSync(`${dir}/server.json`) ? JSON.parse(readFileSync(`${dir}/server.json`, "utf8")) : null;
const b = await chromium.launch();
for (const s of list) {
  const [width, height] = s.size;
  const c = await b.newContext({ viewport: { width, height }, deviceScaleFactor: s.scale ?? 1, timezoneId: "Asia/Dubai", isMobile: width < 500, hasTouch: width < 500 });
  const p = await c.newPage();
  const bad = [];
  p.on("pageerror", (e) => bad.push(e.message));
  if (server && !s.off)
    await p.route("http://localhost:8790/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      return path in server ? r.fulfill({ json: server[path], headers: { "access-control-allow-origin": "*" } }) : r.abort();
    });
  try {
    await p.goto(`http://localhost:5188${s.path}`);
    if (s.wait) await p.getByText(s.wait, { exact: false }).first().waitFor({ timeout: 45_000 });
    for (const x of s.click ?? []) await p.getByText(x).first().click();
    await p.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = "eager"; return i.decode().catch(() => {}); })));
    await p.waitForTimeout(s.rest ?? 6000);
    if (s.full) {
      // what only loads once it is near the screen; and the film grain, which is fixed to the screen, over the whole page
      await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } scrollTo(0, 0); });
      await p.addStyleTag({ content: "body{position:relative}body::after{position:absolute!important}" });
    }
    await p.waitForTimeout(s.full ? 3500 : 0);
    if (s.y) { await p.evaluate((y) => scrollTo(0, y), s.y); await p.waitForTimeout(4500); }
    if (s.focus) await p.locator(s.focus).focus().then(() => p.keyboard.press("ArrowLeft"));
  } catch (e) {
    bad.push(e.message.split("\n")[0]);
  }
  await p.screenshot({ path: `${out}/${s.name}.png`, fullPage: Boolean(s.full) });
  const { words, wide } = await p.evaluate(() => {
    const seen = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const t = w.currentNode.textContent.trim();
      const e = w.currentNode.parentElement;
      if (!t || !e || e.closest("nav, header.nav, .j-tabs, .sr-only, .skip")) continue;
      const r = document.createRange();
      r.selectNodeContents(w.currentNode);
      const q = r.getBoundingClientRect();
      if (q.width > 1 && q.top < innerHeight && q.bottom > 0) seen.push(...t.split(/\s+/));
    }
    return { words: seen.length, wide: document.documentElement.scrollWidth - innerWidth };
  });
  console.log(`${s.name}  ${words} words  overflow ${wide}${bad.length ? `  PROBLEM ${bad.join(" | ").slice(0, 300)}` : ""}`);
  await c.close();
}
await b.close();
