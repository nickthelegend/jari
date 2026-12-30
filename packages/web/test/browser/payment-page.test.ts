/** Public testnet reads, no paid work. Fail on any attempted submission. */
import { chromium } from "playwright-core";
import { preview } from "vite";
import { expect, it } from "vitest";
import { OURS } from "@jari/sdk";
import { freePort } from "../free-port";

it("never sends a disconnected purchase after going online on another page", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}` });
    page.setDefaultTimeout(60_000);
    const sent: string[] = [];
    let hold = false;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (hold && req.postData()?.includes('"simulateTransaction"')) await gate;
      const url = new URL(req.url());
      if (url.hostname === "friendbot.stellar.org" || (req.method() === "POST" && (req.postData()?.includes('"sendTransaction"') || /\/(ask|pay)$/.test(url.pathname)))) {
        sent.push(new URL(req.url()).pathname);
        return route.abort();
      }
      return route.continue();
    });
    const owner = OURS[0];
    for (const [path, label] of [
      [`/traders/${owner}/laggard`, /^Rent, /],
      [`/agents/${owner}/proofreader`, /^Subscribe, /],
      [`/traders/${owner}/snapback`, /^Start a split,/],
      [`/work?agent=${owner}/watcher`, /^Hire/],
      ["/team", /^Start, at most/],
    ] as const) {
      await page.goto(path);
      if (path.startsWith("/work")) await page.getByLabel("The whole job").fill("Check the page.");
      if (path === "/team") {
        await page.locator(".tm-desk textarea").fill("Check the text.");
        await page.locator(".tm-row li").nth(1).locator("button").first().click();
        await page.locator(".tm-desk textarea").fill("Read the page.");
      }
      const button = page.getByRole("button", { name: label }).first();
      await button.waitFor();
      await page.context().setOffline(true);
      await button.click();
      await page.getByText("You're offline. Nothing was paid.", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
      await page.locator(".nav-links").getByText("Rankings").click();
      await page.waitForURL("**/rankings");
      await page.context().setOffline(false);
      await page.waitForFunction(() => navigator.onLine);
      await page.getByRole("heading", { name: "Bad records stay." }).waitFor();
      expect(sent).toEqual([]);
    }
    // Start online, hold the balance simulation across navigation, then release it
    // after reconnecting. No fabricated RPC answer and no wallet funding.
    await page.goto(`/traders/${owner}/laggard`);
    const rent = page.getByRole("button", { name: /^Rent, / }).first();
    await rent.waitFor();
    hold = true;
    const preparing = page.waitForRequest((req) => !!req.postData()?.includes('"simulateTransaction"'));
    await rent.click();
    await preparing;
    await page.context().setOffline(true);
    await page.getByText("You're offline. Nothing was paid.", { exact: true }).waitFor();
    await page.locator(".nav-links").getByText("Rankings").click();
    await page.waitForURL("**/rankings");
    await page.context().setOffline(false);
    hold = false;
    resume();
    await page.waitForFunction(() => navigator.onLine);
    await page.waitForTimeout(5000);
    expect(sent).toEqual([]);
  } finally {
    await browser.close();
    await site.close();
  }
}, 360_000);
