/**
 * "No gain, no rent" on the page, beside what the chain says: the terms before anybody pays, the way to the other kinds of rental and back,
 * and how every finished one ended. It opens our own Snapback, which is online for everybody, and pays nothing: a wallet of a test would stand
 * in the public list like a real renter. Paying is in packages/node/test/testnet/gain.test.ts and in `pnpm record:gain`.
 * Needs Chrome. About a minute.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { backBy, connect, readAgent, toUnits, type AgentRef } from "@jari/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import { chromium, type Browser, type Page, type Route } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D } from "../../src/data/recorded";
import { freePort } from "../free-port";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const PORT = await freePort();
const base = resolve(ROOT, ".jari/tests");
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, "gain-")); // the built page and a picture of each window
/** What `pnpm record:gain` saved: our own renters, and how each of their rentals ended. */
const saved = readdirSync(resolve(ROOT, "runs")).filter((f) => /^gain-.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(resolve(ROOT, "runs", f), "utf8")));
const ref: AgentRef = saved[0].record;
const mine = saved.filter((d) => d.record.owner === ref.owner && d.record.n === ref.n).flatMap((d) => d.rentals.map((r: any) => ({ ...r, floor: BigInt(d.offer.floor) })));
const p = connect(D);
const gain = p.gain!;

let browser: Browser;
let page: Page;
let site: ChildProcess;
const broken: string[] = [];
const now = () => Math.floor(Date.now() / 1000);
const side = () => page.locator(".t-side").innerText();
const press = (name: RegExp | string) => page.getByRole("button", { name }).first().click();
const offered = () => page.getByText("your rent comes back.").waitFor({ timeout: 40_000 });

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
  for (let i = 0; !(await fetch(`http://localhost:${PORT}`).then((r) => r.ok, () => false)); i++) {
    if (i > 40) throw new Error("the page isn't served");
    await new Promise((r) => setTimeout(r, 250));
  }
  await page.goto(`http://localhost:${PORT}/traders/${ref.owner}/${saved[0].agent.id}`);
  page.setDefaultTimeout(30_000); // a press that finds nothing says so
  await offered().catch(() => {
    throw new Error("Snapback isn't online, or isn't offered with \"No gain, no rent\" at the moment. Nothing was tested.");
  });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  site?.kill();
});

describe("No gain, no rent", { timeout: 90_000 }, () => {
  it("says the terms that are on chain, and when the rent is back at the latest", async () => {
    const [g, a] = await Promise.all([gain.agent(ref), readAgent(p.chain, ref)]);
    const offer = g!.offers.find((o) => o.secs === 3600)!;
    const price = (Number(offer.price) / 1e7).toFixed(2);
    // the size of its calls comes with the list of them
    await page.waitForFunction(() => !document.querySelector(".g-deal")!.textContent!.includes("…"), undefined, { timeout: 60_000 });
    const says = await side();
    expect(says).toContain(`${price} USDC / hour`);
    expect(says).toContain(`Rent, ${price} USDC`);
    expect(says).toContain("Its calls together end above 0");
    expect(says).toContain(`${(Number(offer.floor) / 1e7).toLocaleString("en-US")} of 10,000, or you're repaid`);
    expect(says).toContain("A lucky agent that bets big can keep your rent. This pays you back when it fails. It doesn't prove skill.");
    // as big as the largest call that is open now, or bigger
    const most = Number(says.match(/It bets\s+(?:up to )?(\d+)% at a time/)![1]);
    for (const c of a!.open) expect(most).toBeGreaterThanOrEqual(Math.round(Number(c.size) / Number(toUnits(100))));
    // to the minute, never too early
    const at = says.match(/Within hours, (?:.* )?(\d\d):(\d\d) at the latest/)!;
    const last = new Date(backBy(now() + offer.secs) * 1000);
    const early = last.getHours() * 60 + last.getMinutes() - (Number(at[1]) * 60 + Number(at[2]));
    expect(Math.abs(((early + 720 + 1440) % 1440) - 720)).toBeLessThanOrEqual(1);
  });

  it("is only for the length it is made for, and one press leads back to it", async () => {
    await page.locator(".t-side").getByText("Week", { exact: true }).click();
    await page.getByText("USDC / week").waitFor();
    // the split card comes once the chain has said how many may share a week
    await page.locator(".t-side").getByText("“No gain, no rent” doesn't cover a split.").waitFor();
    expect(await side()).not.toContain("comes back.");
    expect(await side()).toContain("“No gain, no rent” doesn't cover a split.");
    await press(/^No gain, no rent/);
    await offered();
    await press("Rent it without this");
    await page.getByRole("button", { name: /^No gain, no rent/ }).waitFor();
    expect(await side()).not.toContain("comes back.");
    await press(/^No gain, no rent/);
    await offered();
  });

  it("nothing sticks out in any window", async () => {
    for (const [width, height] of [[390, 844], [768, 1024], [1024, 768], [1280, 720], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(dir, `offer-${width}.png`), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} wide`).toBe(width);
    }
  });

  it("shows how each finished rental ended, those that went to the owner too, and which renters were us", async () => {
    // the public server forgets after a week, the page and this test don't forget our own
    const live = (await gain.ended(ref)).map((e) => ({ who: e.who, k: e.k, earned: e.earned, tx: e.tx }));
    const older = mine.filter((r) => r.settled && !live.some((l) => l.who === r.who && l.k === r.k)).map((r) => ({ who: r.who, k: r.k, earned: r.settled.earned, tx: r.settled.tx }));
    const all = [...live, ...older];
    expect(all.length).toBeGreaterThan(0);
    const rows = page.locator("#no-gain-no-rent li");
    await rows.first().waitFor();
    const more = page.locator("#no-gain-no-rent button");
    if (await more.count()) await more.click();
    for (const e of all) {
      const says = await rows.filter({ has: page.locator(`a[href$="${e.tx}"]`) }).innerText();
      expect(says, e.tx).toContain(e.earned ? "The owner got the rent" : "The rent went back");
      expect(says.includes("Ours"), e.tx).toBe(mine.some((r) => r.who === e.who));
    }
    // the contract's word, worked out again: above zero and enough of it bet, or it went back
    for (const { settled: r, floor } of mine) if (r) expect(r.earned, r.tx).toBe(BigInt(r.gain) > 0n && BigInt(r.size) >= floor);
  });

  /** The page in a browser of its own. `asked` is called with every question about the offer's contract. */
  async function visitor(path: string, asked: (route: Route) => unknown) {
    const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    p.on("pageerror", (e) => broken.push(e.message));
    const id = Buffer.from(StrKey.decodeContract(gain.id));
    await p.route("**/*", (route) => {
      const q = route.request().method() === "POST" ? route.request().postData() ?? "" : "";
      const keys: string[] = q.includes("getLedgerEntries") ? (JSON.parse(q).params.keys ?? []) : [];
      return keys.some((k) => Buffer.from(k, "base64").includes(id)) ? asked(route) : route.continue();
    });
    await p.goto(`http://localhost:${PORT}${path}`);
    return p;
  }

  it("can be rented the other way after eight seconds, when nobody answers what it offers", async () => {
    let since = 0;
    const p = await visitor(`/traders/${ref.owner}/${saved[0].agent.id}`, () => void (since ||= Date.now())); // the question stays open for good
    await p.getByRole("button", { name: /^Rent, / }).waitFor({ timeout: 30_000 });
    expect(await p.locator(".t-side").innerText()).not.toContain("comes back.");
    expect(await p.locator(".g-wait").count()).toBe(0);
    expect(Date.now() - since).toBeLessThan(10_000);
    await p.context().close();
  });

  it("doesn't change the card under a finger when the answer comes late, and one press leads to the offer", async () => {
    let answer = false;
    const p = await visitor(`/traders/${ref.owner}/${saved[0].agent.id}`, (route) => (answer ? route.continue() : route.abort()));
    await p.getByText("USDC / week").waitFor({ timeout: 40_000 });
    answer = true;
    const way = p.getByRole("button", { name: /^No gain, no rent/ });
    await way.waitFor({ timeout: 40_000 });
    expect(await p.locator(".t-side").innerText()).toContain("USDC / week");
    await way.click();
    await p.getByText("your rent comes back.").waitFor();
    await p.context().close();
  });

  it("the list of agents asks once what they offer, and once for the visitor's own rentals", async () => {
    const asked: number[] = []; // how many entries each question was about
    const p = await visitor("/traders", (route) => (asked.push(JSON.parse(route.request().postData()!).params.keys.length), route.continue()));
    await p.locator(".g-tag").first().waitFor({ timeout: 40_000 });
    await p.waitForTimeout(2000);
    expect(asked.length, `questions about ${asked.join(", ")} entries`).toBeLessThanOrEqual(2);
    await p.context().close();
  });

  it("the page broke nowhere", () => expect(broken).toEqual([]));
});
