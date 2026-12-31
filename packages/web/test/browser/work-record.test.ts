import { chromium } from "playwright-core";
import { preview } from "vite";
import { expect, it } from "vitest";
import { OURS } from "@jari/sdk";
import { freePort } from "../free-port";

it("agrees on all three pages, including a cold visit without the owner", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}` });
    page.setDefaultTimeout(60_000);
    const href = `/agents/${OURS[0]}/watcher`;
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/rankings");
      const row = page.locator("tr").filter({ has: page.locator(`a[href="${href}"]`) });
      await row.getByText(/USDC lost/).waitFor();
      const counts = await row.locator('[data-h="Done"], [data-h="Failed"], [data-h="No answer"]').allTextContents();
      expect(Number(counts[1])).toBeGreaterThan(0);
      await row.locator(`a[href="${href}"]`).click();
      await page.locator(".j-record").getByText(/USDC lost/).waitFor();
      expect(await page.locator(".j-record dd").allTextContents()).toEqual(counts);
      expect((await page.locator(".j-record").boundingBox())!.y).toBeLessThan(600);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.getByRole("link", { name: "See jobs" }).click();
      await page.locator("#record-jobs li a").first().waitFor();
      expect(await page.locator("#record-jobs li").first().innerText()).toMatch(/Not done|No answer|Failed|refused/);
      await page.goto(`/my-agent?owner=${OURS[0]}`);
      await page.locator(".bk-list li").filter({ hasText: "Page watcher" }).getByText(new RegExp(`${counts[0]} done, ${counts[1]} failed`)).waitFor();
    }
    for (const agent of ["watcher", "reviewer", "proofreader", "foreman"]) {
      await page.goto(`/agents/${OURS[0]}/${agent}`);
      await page.locator(".j-overview .j-record").waitFor();
      await page.locator(".j-customers summary").filter({ hasText: /customer/i, hasNotText: /Checking/ }).waitFor();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const layout = await page.locator(".j-agent").evaluate((root) => {
          const walker = document.createTreeWalker(root.querySelector(".j-overview")!, NodeFilter.SHOW_TEXT);
          const words: string[] = [];
          const sizes: number[] = [];
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement!;
            // checkVisibility: a closed list has a size in Chrome, but nobody sees its words
            if (el.closest(".sr-only, [aria-hidden=true]") || !el.checkVisibility()) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            const box = range.getBoundingClientRect();
            if (!box.width || box.top >= innerHeight || box.bottom <= 0) continue;
            sizes.push(parseFloat(getComputedStyle(el).fontSize));
            words.push(...(n.textContent?.match(/[a-z0-9]+(?:[’.']\w+)*/gi) ?? []));
          }
          return { words, smallest: Math.min(...sizes), excess: document.documentElement.scrollWidth - innerWidth,
            bottom: root.querySelector(".j-record")!.getBoundingClientRect().bottom,
            price: root.querySelector("#hire")!.getBoundingClientRect().top };
        });
        expect(layout.words.length, layout.words.join(" ")).toBeLessThan(35);
        expect(layout.smallest).toBeGreaterThanOrEqual(13);
        expect(layout.excess).toBeLessThanOrEqual(0);
        expect(layout.bottom).toBeLessThan(Math.min(layout.price, 844));
        // The record comes first, and the price still begins on the same screen.
        expect(layout.price).toBeLessThan(600);
      }
    }
    for (const [goal, agent] of [["translate a menu into French", "foreman"], ["check my code for bugs", "reviewer"]]) {
      await page.goto("/");
      const field = page.getByRole("searchbox", { name: "What do you need done?" });
      await field.fill(goal);
      const expected = `/agents/${OURS[0]}/${agent}`;
      await page.waitForFunction((href) => document.querySelector(".fp-grid a")?.getAttribute("href") === href, expected);
      await field.press("Enter");
      await page.waitForURL("**/agents");
      await page.waitForFunction((href) => document.querySelector(".ag-grid a")?.getAttribute("href") === href, expected);
      await page.waitForFunction(() => document.title === "Agents | Jari");
    }
    await page.goto("/agents/made-up/watcher");
    await page.getByRole("heading", { name: "No such agent." }).waitFor();
    const cold = await browser.newPage();
    cold.setDefaultTimeout(60_000);
    await cold.route("**/*", (r) => /\/(agents|jobs\/watcher)$/.test(new URL(r.request().url()).pathname) ? r.abort() : r.continue());
    await cold.goto(`http://localhost:${port}${href}`);
    await cold.getByText("Small jobs unavailable").waitFor();
    expect(Number(await cold.locator(".j-record dd").nth(1).textContent())).toBeGreaterThan(0);
  } finally {
    await browser.close();
    await site.close();
  }
}, 360_000);

it("shows test funding, recorded owners and trading terms on a phone", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}`, viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" });
    page.setDefaultTimeout(60_000);
    await page.goto("/work");
    await page.locator(".nav-net").filter({ hasText: "Testnet" }).waitFor();
    await page.locator(".j-wallet").click();
    await page.getByText("Test money arrives automatically when you pay.").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^All \d+$/ }).last().click();
    await page.getByText("Helper, Ours").first().waitFor();
    await page.getByText("Spanish, Ours").first().waitFor();
    await page.goto(`/traders/${OURS[0]}/laggard`);
    await page.locator(".t-head .t-stake").waitFor();
    await page.locator(".j-cover").filter({ hasText: /refunded|exclude|USDC free/ }).waitFor();
    await page.goto(`/traders/${OURS[0]}/hunch`);
    await page.locator(".t-call .t-prices span").filter({ hasText: /UTC/ }).first().waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await browser.close();
    await site.close();
  }
}, 240_000);

it("shows every number of the rankings on a tablet, and keeps the search off the links with money in the wallet", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}` });
    page.setDefaultTimeout(60_000);
    await page.goto("/rankings");
    for (const tab of ["Work", "Trading"]) {
      await page.locator(".rk-tabs").getByRole("button", { name: tab }).click();
      await page.locator(`.rk [data-h="${tab === "Work" ? "Hired" : "Calls"}"]`).first().waitFor();
      for (const width of [768, 900, 1024, 1099, 1100, 1200, 1239, 1240, 1280, 1366, 1439, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(300);
        const seen = await page.evaluate(() => {
          const side = (s: string) => document.querySelector(s)!.getBoundingClientRect();
          document.querySelector(".j-wallet")!.lastChild!.textContent = "1234.56 USDC";
          const box = document.querySelector(".rk-box")!;
          return { hidden: box.scrollWidth - box.clientWidth, left: side(".nav-links").left - side(".logo").right, right: side(".nav-right").left - side(".nav-links").right };
        });
        expect(seen.hidden, `${tab} at ${width}`).toBeLessThanOrEqual(0);
        expect(seen.left, `links after the name at ${width}`).toBeGreaterThan(8);
        expect(seen.right, `links before the search at ${width}`).toBeGreaterThan(8);
      }
    }
  } finally {
    await browser.close();
    await site.close();
  }
}, 180_000);
