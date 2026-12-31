/** Run after building the site. The published Code reviewer has payments from our recorded Foremen. */
import { chromium } from "playwright-core";
import { preview } from "vite";
import { expect, it } from "vitest";
import { OURS, connect, readCustomers } from "@jari/sdk";
import { D, txUrl } from "../../src/data/recorded";
import { freePort } from "../free-port";

it("opens customer evidence on demand without changing rank, then checks the same agent at 390px", async () => {
  const port = await freePort();
  const site = await preview({ preview: { host: "localhost", port, strictPort: true } });
  const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(60_000);
    const agent = { owner: OURS[0], id: "reviewer", name: "Code reviewer" };
    const href = `/agents/${agent.owner}/${agent.id}`;
    const row = page.locator("tr").filter({ has: page.locator(`a[href="${href}"]`) });
    const order = () => page.locator(".rk tbody th > a").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const calls: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === `/accounts/${agent.owner}/payments`) calls.push(r.url());
    });
    await page.goto(`http://localhost:${port}/rankings`);
    const check = row.getByRole("button", { name: /^Check customers/ });
    const more = page.locator("tr.rk-more");
    await check.waitFor();
    const before = await order();
    expect(calls).toHaveLength(0);
    const tall = (await row.boundingBox())!.height;
    // The same button changes from Check to Hide. The second click must
    // leave the replacement action untouched, just like a vote warning.
    await check.dblclick();
    await row.getByRole("button", { name: /^Hide customers/ }).waitFor();
    const expected = await readCustomers(connect(D), agent);
    expect(expected.customers).toBeGreaterThan(0);
    const proof = expected.details.flatMap((d) => d.evidence).find((e) => e.transactions.length)!; // "Ours" can stand alone, from our list
    const evidence = `.j-customers a[href="${txUrl(proof.transactions[0])}"]`;
    await more.locator(evidence).waitFor();
    await more.getByText(`${expected.customers} customers · ${expected.ours} Ours`).waitFor();
    expect(await row.locator('[data-h="Payers"]').evaluate((el) => el.firstChild?.textContent)).toBe(String(expected.customers));
    expect(await more.locator(".j-customers li").count()).toBe(expected.customers);
    // The agent's own numbers stay where they were, right above.
    expect(Math.abs((await row.boundingBox())!.height - tall)).toBeLessThan(2);
    await more.getByText(`Largest customer paid ${expected.biggest_share_pct}%.`).waitFor();
    expect(await order()).toEqual(before);
    await fits();
    await row.locator(`a[href="${href}"]`).click();
    await page.locator(".j-customers summary").filter({ hasText: /\d+ customer/ }).click();
    await page.getByText("No link found doesn't prove two people.", { exact: true }).waitFor();
    await page.locator(evidence).waitFor();
    expect(calls).toHaveLength(1);
    await fits();
    // A cold agent page can still locate the reviewer's payments without our server's list.
    let missed = false;
    await page.route("**/settlements", (r) => {
      missed = true;
      return r.abort();
    });
    await page.reload();
    await page.locator(".j-customers summary").filter({ hasText: `${expected.customers} customer` }).click();
    await page.locator(".j-customers").getByText(`Largest customer paid ${expected.biggest_share_pct}%.`).waitFor();
    expect(missed).toBe(true);
    await fits();
    await page.unroute("**/settlements");
    // Lose access to payment histories, while keeping the contracts readable.
    await page.route("**/accounts/*/payments?*", (r) => r.abort());
    await page.reload();
    await page.locator(".j-customers summary").filter({ hasText: /not checked/i }).waitFor();
    await fits();
  } finally {
    await browser.close();
    await site.close();
  }
}, 180_000);
