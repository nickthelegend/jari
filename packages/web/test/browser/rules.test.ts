/** Run after build:node and build:web. A real local owner session and fresh
 * testnet budget. Requests stop before any model sees a question. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { connect, TESTNET, toUnits } from "@jari/sdk";
import { Buyer } from "../../../cli/dist/buyer.js";
import { budgetPage } from "../../../cli/dist/budget-page.js";
import { D } from "../../src/data/recorded";

it("manages a budget at 390px and sees new requests without reloading", async () => {
  const c = connect(D);
  expect(c.chain.net.passphrase).toBe(TESTNET.passphrase);
  const dir = mkdtempSync(join(tmpdir(), "jari-owner-"));
  const owner = new Buyer(c, dir, undefined, true);
  const agent = new Buyer(c, dir, () => "http://localhost:1");
  const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  let local: Awaited<ReturnType<typeof budgetPage>> | undefined;
  try {
    await owner.connect("1", () => {});
    local = await budgetPage(owner);
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(90000);
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    const see = (text: string) => page.getByText(text, { exact: true }).waitFor();
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    let shot = 0;
    const picture = async () => {
      if (!process.env.SHOTS) return;
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.SHOTS}/rules-${++shot}.png` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${process.env.SHOTS}/rules-${shot}-wide.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
    };
    const url = new URL(local.url);
    await page.goto(url.origin + url.pathname + url.search);
    await see("Your AI’s budget");
    const bar = page.getByRole("progressbar", { name: "Daily spending" });
    expect(await bar.getAttribute("aria-valuenow")).toBe("0");
    expect(await bar.locator(".rail").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(0);
    await page.goto(local.url);
    await page.reload();
    await click("Spending rules");
    await page.locator('[name="per_hire"]').fill("0.6");
    await page.locator('[name="per_day"]').fill("1");
    await page.locator('[name="ask_above"]').fill("0.1");
    await page.locator('[name="ends"]').fill(new Date(Date.now() + 3600000).toISOString().slice(0, 16));
    await page.getByText("My list", { exact: true }).click();
    expect(await page.getByRole("button", { name: "Save rules" }).isDisabled()).toBe(true);
    await page.getByText("Any", { exact: true }).click();
    await fits();
    await picture();
    await click("Save rules");
    await page.locator(".bd-three", { hasText: "Asks above0.1" }).waitFor();
    expect(await owner.myRules()).toMatchObject({ per_hire_usdc: "0.6", per_day_usdc: "1" });
    const seller = (await agent.list()).find((a) => a.card.state === "online" && BigInt(a.card.unitPrice) <= toUnits("0.2"));
    if (!seller) throw new Error("An online testnet agent is needed for this request.");
    for (const [i, reason] of ["Review a change", "Check a test"].entries()) {
      await expect(agent.prepareLimit(seller, toUnits("0.2"), reason)).rejects.toThrow("request " + (i + 1));
      await see(reason);
      await fits();
      if (i) await picture();
      await click(i ? "Approve" : "Reject");
      await see(i ? "Approved · Waiting for retry" : "Nothing waiting");
    }
    expect(await owner.waitingRequests()).toMatchObject([{ request: "2", approved: true }]);
    await click("Pause");
    await see("Spending paused");
    expect(await owner.waitingRequests()).toEqual([]);
    await click("Close");
    await click("Close permanently");
    await see("Budget closed");
    expect(await owner.myRules()).toMatchObject({ closed: true, spent_today_usdc: "0" });
    await page.goto(url.origin + "/rankings");
    await page.locator('.rk-row img[src*="chair-foreman"]').waitFor({ state: "attached" });
    expect(await page.locator(".rk-row img").count()).toBe(8);
    await fits();
    const calls: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/hires") calls.push(r.url());
    });
    await page.goto(url.origin + "/team");
    await see("Who hired whom");
    // A running Foreman is needed for the live branch of the tree.
    await expect.poll(() => new Set(calls).size < calls.length, { timeout: 90000 }).toBe(true);
  } finally {
    local?.server.close();
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 420000);

it("serves the built page and signs for the selected local owner session", async () => {
  const c = connect(D);
  expect(c.chain.net.passphrase).toBe(TESTNET.passphrase);
  const dir = mkdtempSync(join(tmpdir(), "jari-local-"));
  const owner = new Buyer(c, dir, undefined, true);
  let local: Awaited<ReturnType<typeof budgetPage>> | undefined;
  try {
    await owner.connect("1", () => {});
    local = await budgetPage(owner);
    const url = new URL(local.url);
    const budget = url.searchParams.get("budget");
    const session = new URLSearchParams(url.hash.slice(1)).get("owner");
    const page = await fetch(url);
    expect(page.status).toBe(200);
    const src = (await page.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    expect(src).toBeTruthy();
    expect((await fetch(url.origin + src)).headers.get("content-type")).toMatch(/javascript/);
    const send = (action: string, token = session, confirm = budget, origin = url.origin) =>
      fetch(url.origin + "/owner", {
        method: "POST",
        headers: { origin, authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ action, confirm, args: {} }),
      });
    expect((await send("pause", "")).status).toBe(403);
    expect((await send("pause", session, budget, "https://example.com")).status).toBe(403);
    expect((await send("pause", session, "other")).status).toBe(400);
    expect((await send("hire")).status).toBe(400);
    expect((await owner.myRules()).paused).toBe(false);
    expect((await send("pause")).status).toBe(200);
    expect((await owner.myRules()).paused).toBe(true);
    expect(await (await send("close")).json()).toMatchObject({ returned_usdc: "1" });
    expect((await owner.myRules()).closed).toBe(true);
  } finally {
    local?.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 240000);
