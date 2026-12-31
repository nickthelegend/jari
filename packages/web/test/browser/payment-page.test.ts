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
      await page.context().setOffline(false);
      await page.getByText("Back online. Nothing was paid.", { exact: true }).waitFor();
      expect(sent).toEqual([]);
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

it("gates Rent across reload until Stellar rules out an unsent attempt", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}` });
    page.setDefaultTimeout(60_000);
    await page.goto(`/traders/${OURS[0]}/laggard`);
    await page.locator(".j-wallet").click();
    const address = await page.locator(".j-purse-a a").getAttribute("title");
    // A local journal entry with an unsubmitted hash. Use the real RPC for expiry.
    await page.evaluate((wallet) => {
      const hash = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(`jari.pending.v1/${wallet}/${location.pathname}`, JSON.stringify({ kind: "seat", hashes: [hash], until: Math.floor(Date.now() / 1000) - 120 }));
    }, address);
    let resume!: () => void;
    const hold = new Promise<void>((resolve) => { resume = resolve; });
    await page.route("**/*", async (route) => {
      if (route.request().postData()?.includes('"getTransaction"')) await hold;
      await route.continue();
    });
    await page.reload();
    await page.getByText("Checking your payment", { exact: true }).waitFor();
    const rent = page.getByRole("button", { name: /^Rent, / });
    expect(await rent.count()).toBe(0);
    resume();
    await page.getByText(/Payment expired/).waitFor();
    await rent.first().waitFor();
  } finally {
    await browser.close();
    await site.close();
  }
}, 150_000);
