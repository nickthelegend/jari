import { chromium } from "playwright-core";
import { preview } from "vite";
import { expect, it } from "vitest";
import { freePort } from "../free-port";

it("keeps goals in history across search, selection and reload without paying", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ baseURL: `http://localhost:${port}`, viewport: { width, height: 844 } });
      page.setDefaultTimeout(60_000);
      const sent: string[] = [];
      await page.route("**/*", (route) => {
        const req = route.request();
        if (req.postData()?.includes('"sendTransaction"') || /friendbot\.stellar|\/(ask|pay)$/.test(req.url())) {
          sent.push(req.url());
          return route.abort();
        }
        return route.continue();
      });
      await page.goto("/");
      const goal = "check my code for bugs";
      await page.locator(".fp-find input").fill(goal);
      await page.getByLabel("Find agents").click();
      await page.waitForURL("**/agents");
      expect(await page.locator(".ag input").inputValue()).toBe(goal);
      await page.locator('.ag-card[href$="/reviewer"]').first().click();
      const check = async (q: string) => {
        const box = page.locator("#hire textarea");
        await box.waitFor();
        expect(await box.inputValue()).toBe(q);
        expect(new URL(page.url()).search).toBe("");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      };
      await check(goal);
      await page.locator("#hire .j-price").filter({ hasText: "counted in tens" }).waitFor();
      await page.getByRole("link", { name: "Execution limits" }).waitFor();
      await page.reload();
      await check(goal);
      await page.goto("/search");
      await page.locator(".fs-page input").fill("proofreader");
      await page.locator('.fs-hit[href$="/proofreader"]').first().click();
      await check("proofreader");
      await page.reload();
      await check("proofreader");
      expect(sent).toEqual([]);
      await page.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
}, 300_000);
