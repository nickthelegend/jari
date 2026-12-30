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
    const cold = await browser.newPage();
    await cold.route("**/*", (r) => /\/(agents|jobs\/watcher)$/.test(new URL(r.request().url()).pathname) ? r.abort() : r.continue());
    await cold.goto(`http://localhost:${port}${href}`);
    await cold.getByText("Small jobs unavailable").waitFor();
    expect(Number(await cold.locator(".j-record dd").nth(1).textContent())).toBeGreaterThan(0);
  } finally {
    await browser.close();
    await site.close();
  }
}, 240_000);
