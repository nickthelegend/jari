/**
 * "Try to cheat", as a visitor plays it: a new throwaway wallet, six real testnet transactions, six refusals by our contracts, and all of
 * them still there after a reload. Each hash on the page is read back from the ledger: failed, and for the reason the page gives.
 * Needs Chrome. About a minute and a half. SHOTS=<folder> keeps pictures.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LIES, connect, horizonTx } from "@jari/sdk";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D } from "../../src/data/recorded";
import { freePort } from "../free-port";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const PORT = await freePort();
const base = resolve(ROOT, ".jari/tests");
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, "cheat-"));
const p = connect(D);
const url = `http://localhost:${PORT}/cheat`;
let browser: Browser, page: Page, site: ChildProcess;
const broken: string[] = [];
const shot = async (name: string) => void (process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/cheat-${name}.png` })));
const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

beforeAll(async () => {
  const web = resolve(ROOT, "packages/web");
  const vite = resolve(web, "node_modules/vite/bin/vite.js");
  const start = (args: string[]) => spawn(process.execPath, [vite, ...args], { cwd: web, env: { ...process.env, VITE_JARI_API: "off", VITE_JARI_NODE: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  const built = start(["build", "--outDir", join(dir, "web"), "--logLevel", "error"]);
  let log = "";
  for (const s of [built.stdout!, built.stderr!]) s.on("data", (x) => (log += x));
  await new Promise<void>((ok, no) => built.once("exit", (c, signal) => (c === 0 ? ok() : no(new Error(`the page doesn't build (${signal ?? c})\n${log.slice(-3000)}`)))));
  site = start(["preview", "--outDir", join(dir, "web"), "--port", String(PORT), "--strictPort"]);
  browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on("pageerror", (e) => broken.push(e.message));
  for (let i = 0; !(await fetch(url).then((r) => r.ok, () => false)); i++) {
    if (i > 40) throw new Error("the page isn't served");
    await new Promise((r) => setTimeout(r, 250));
  }
  page.setDefaultTimeout(30_000);
}, 120_000);
afterAll(async () => {
  await browser?.close();
  site?.kill();
});

describe("Try to cheat", { timeout: 200_000 }, () => {
  it("offers six lies, and nothing is sent before a press", async () => {
    await page.goto(url);
    await page.getByRole("heading", { name: "Try to cheat." }).waitFor();
    expect(await page.locator(".ch li").count()).toBe(LIES.length);
    expect(await page.locator(".ch li a").count()).toBe(0);
    expect(await wide()).toBeLessThanOrEqual(0);
    await page.waitForTimeout(600);
    await shot("start-1440");
  });
  it("one press sends all six, and each is refused on the ledger for the reason it says", async () => {
    await page.getByRole("button", { name: "Send all six" }).click();
    await page.locator('.ch li[data-is="refused"]').first().waitFor({ timeout: 90_000 });
    await shot("during-1440");
    await page.getByText("6 of 6").waitFor({ timeout: 100_000 });
    expect(await page.locator(".ch [role=alert]").count()).toBe(0);
    const links = await page.locator(".ch li a").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
    expect(new Set(links).size).toBe(LIES.length);
    const names = await Promise.all(
      links.map(async (l) => {
        const hash = l.split("/").at(-1)!;
        expect((await horizonTx(hash))!.successful, hash).toBe(false);
        const got = await p.chain.server.getTransaction(hash);
        return got.status === "FAILED" ? (p.chain.chainError(got as never, "refusal").detail.name ?? null) : got.status;
      }),
    );
    expect(names).toEqual(LIES.map((l) => l.error));
    await page.waitForTimeout(700);
    await shot("done-1440");
  });
  it("they are still there after a reload, also on a phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByText("6 of 6").waitFor();
    expect(await wide()).toBeLessThanOrEqual(0);
    await page.waitForTimeout(700);
    await shot("done-390");
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByRole("button", { name: "Send all six" }).waitFor();
    expect(await page.locator(".ch li a").count()).toBe(0);
    await page.waitForTimeout(400);
    await shot("start-390");
  });
  it("the front page leads here", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url.replace("cheat", ""));
    await page.waitForTimeout(1500);
    await shot("front-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await shot("front-390");
    await page.getByRole("link", { name: "Or try to cheat" }).click();
    await page.getByRole("button", { name: "Send all six" }).waitFor();
  });
  it("says what happened when Stellar can't be reached, and can be tried again", async () => {
    await page.route(/friendbot|soroban|horizon/, (r) => r.abort());
    await page.getByRole("button", { name: "Try: Hire yourself" }).click();
    await page.locator(".ch [role=alert]").waitFor({ timeout: 90_000 });
    expect(await page.locator('.ch li[data-is="refused"]').count()).toBe(0);
    await page.getByRole("button", { name: "Try again: Hire yourself" }).waitFor();
    await shot("offline-390");
    await page.unrouteAll();
  });
  it("the page broke nowhere", () => expect(broken).toEqual([]));
});
