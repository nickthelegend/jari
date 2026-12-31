/**
 * Three people in three browsers split a trading agent, through the page, on Stellar testnet: one starts, one joins, one
 * buys the first one's place. Every page a member opens on the way has to work, and nobody can pay while the agent is away. Nothing is mocked: the test puts a new
 * owner online with the real `jari` command and the real trading agent, and the wallets are the ones the page makes.
 * Needs Chrome. About three minutes.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { freePort } from "../free-port";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const NODE = await freePort();
const WEB = await freePort();
const base = resolve(ROOT, ".jari/tests");
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, "browser-")); // stays: it holds a throwaway owner's key

const running: ChildProcess[] = [];
let log = "";
function run(args: string[], env: Record<string, string> = {}, cwd = ROOT) {
  const p = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [p.stdout, p.stderr]) s.on("data", (x) => (log += x));
  running.push(p);
  return p;
}
async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, secs: number): Promise<T> {
  for (const end = Date.now() + secs * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    const x = await look().catch(() => null);
    if (x) return x;
  }
  throw new Error(`${what}: not after ${secs} s\n${log.slice(-3000)}`);
}

let browser: Browser;
let agent: string;
let server: ChildProcess;
const broken: string[] = [];
const open = new Map<string, Page>();
async function person(name: string, width = 1440, height = 900): Promise<Page> {
  const p = await (await browser.newContext({ viewport: { width, height } })).newPage();
  p.on("pageerror", (e) => broken.push(`${name}: ${e.message}`));
  open.set(name, p);
  return p;
}
const press = (p: Page, name: RegExp | string) => p.getByRole("button", { name }).first().click();
/** The windows in which a visitor has to see where to go without scrolling: a phone, a tablet both ways, a small laptop. */
const SIZES = [[390, 844], [768, 1024], [1024, 768], [1280, 720], [1440, 900]] as const;
/** At the top of the page, `what` is in sight, and above the bar at the foot of a phone. A picture of each window stays in this run's folder. */
async function inSight(p: Page, what: Locator, name: string) {
  const was = p.viewportSize()!;
  for (const [width, height] of SIZES) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(400);
    await p.screenshot({ path: join(dir, `${name}-${width}.png`) });
    const box = (await what.boundingBox())!;
    const bar = await p.locator(".j-tabs").boundingBox();
    expect(box.y, `${name} at ${width}x${height}`).toBeGreaterThan(0);
    expect(box.y + box.height, `${name} at ${width}x${height}`).toBeLessThanOrEqual(bar ? bar.y : height);
    expect(await p.evaluate(() => document.documentElement.scrollWidth), `${name} at ${width}x${height}: nothing sticks out`).toBe(width);
  }
  await p.setViewportSize(was);
}
const says = (p: Page, text: string, secs = 90) => p.getByText(text).first().waitFor({ timeout: secs * 1000 });

beforeAll(async () => {
  const env = { JARI_LOCAL_DIR: dir, JARI_LISTED: "off", JARI_WALLET: "new", JARI_NODE_URL: "", JARI_NODE_PORT: String(NODE), ANTHROPIC_API_KEY: "", ANTHROPIC_ENV_FILE: "" };
  const vite = resolve(ROOT, "packages/web/node_modules/vite/bin/vite.js");
  const web = resolve(ROOT, "packages/web");
  const built = run([vite, "build", "--outDir", join(dir, "web"), "--emptyOutDir", "--logLevel", "error"], { VITE_JARI_NODE: `http://localhost:${NODE}` }, web);
  await new Promise<void>((ok, no) => built.once("exit", (c) => (c === 0 ? ok() : no(new Error(log)))));
  run([vite, "preview", "--outDir", join(dir, "web"), "--port", String(WEB), "--strictPort"], {}, web);
  server = run([resolve(ROOT, "packages/cli/dist/main.js"), "start", resolve(ROOT, "agents/snapback"), "--port", String(NODE)], env);
  const info = () => fetch(`http://localhost:${NODE}/agents`).then((r) => r.json() as Promise<{ owner: string; setup?: string; agents: { id: string; state: string; plans: unknown[] }[] }>);
  await until("the owner's wallet is open", async () => !(await info()).setup, 180);
  run([resolve(ROOT, "packages/trader/dist/main.js"), "snapback"], env);
  const on = await until("the trading agent is online with its plans", async () => {
    const i = await info();
    return i.agents.some((a) => a.id === "snapback" && a.state === "online" && a.plans.length === 2) && i;
  }, 240);
  agent = `http://localhost:${WEB}/traders/${on.owner}/snapback`;
  browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
}, 600_000);

/** What each of them saw, when something fails: pictures in `failed/`, which GitHub keeps for a week. */
afterEach(async ({ task }) => {
  if (task.result?.state !== "fail") return;
  const to = resolve(ROOT, "packages/web/test/browser/failed");
  mkdirSync(to, { recursive: true });
  for (const [name, p] of open) await p.screenshot({ path: join(to, `${name}.png`), fullPage: true }).catch(() => {});
  console.error(`${broken.join("\n")}\n${log.slice(-3000)}`);
});

afterAll(async () => {
  await browser?.close();
  // the server pays everyone out before it goes
  await Promise.all(running.filter((p) => p.exitCode === null).map((p) => new Promise((r) => (p.once("exit", r), p.kill("SIGINT")))));
}, 120_000);

describe("splitting a trading agent", () => {
  let link: string;
  let ana: Page, ben: Page, cy: Page;

  /** What a member does after paying: opens the agent, sees that it is theirs, and comes back. */
  async function opens(p: Page) {
    await p.goto(link);
    await says(p, "Everyone's in.");
    await p.getByRole("link", { name: "Open", exact: true }).click();
    await p.waitForURL(agent);
    await p.getByRole("heading", { name: "Snapback", level: 1 }).waitFor();
    await until("the page knows that this visitor has a seat", async () => (await p.locator("#split").count()) === 0 && (await p.getByRole("button", { name: /^Rent,/ }).count()) === 0, 60);
    await p.goBack();
    await says(p, "Everyone's in.");
    expect(await p.getByText("This page broke").count()).toBe(0);
  }

  it("one starts it, from the agent's page", async () => {
    ana = await person("ana");
    await ana.goto(agent);
    await ana.locator("#split .btn").waitFor({ timeout: 120_000 });
    // a name is easy to copy, so an agent that isn't Jari's own says whose it is, and that nobody listed it
    const owner = agent.split("/").at(-2)!;
    const whose = ana.locator(".t-head").getByTitle(owner);
    expect(await whose.innerText()).toBe(`${owner.slice(0, 4)}…${owner.slice(-4)}`);
    expect(await whose.getAttribute("href")).toContain(owner);
    await says(ana, "Not listed");
    await ana.locator(".j-when label", { hasText: "Hour" }).click();
    await ana.getByRole("button", { name: "One hour more" }).click(); // the second one comes back when they cancel
    await ana.locator("#split label").first().click();
    await press(ana, /^Start a split/);
    await ana.waitForURL(/\/split\/\d+$/, { timeout: 180_000 });
    link = ana.url();
    await says(ana, "You're in. 1 of 2.");
  }, 360_000);

  it("someone whose connection drops while paying is told so, on a phone, and can rent once it is back", async () => {
    const dee = await person("dee", 390, 844);
    // this server has lost its own line to testnet: its answer has no count of taken seats, and the page doesn't make one up
    await dee.route(`http://localhost:${NODE}/agents`, async (r) => {
      const answer = await r.fetch();
      const json = await answer.json();
      for (const a of json.agents) a.seats = { total: a.seats.total, taken: null };
      await r.fulfill({ response: answer, json });
    });
    await dee.goto(agent);
    await dee.getByRole("button", { name: /^Rent,/ }).first().waitFor({ timeout: 120_000 });
    await says(dee, "Online");
    expect(await dee.locator(".j-seats").count()).toBe(0);
    expect(await dee.locator("main").innerText()).not.toMatch(/\d+ left|NaN|taken/);
    // from here no question about an account gets an answer (its key starts with eight zero bytes)
    await dee.route(/soroban-testnet/, (r) => (/"AAAAAAAAAA/.test(r.request().postData() ?? "") ? r.abort("internetdisconnected") : r.continue()));
    await press(dee, /^Rent,/);
    await says(dee, "The connection dropped. Check your internet, then try again.");
    expect(await dee.getByText("not found").count()).toBe(0);
    await dee.unroute(/soroban-testnet/);
    await dee.locator(".j-when label", { hasText: "Hour" }).click();
    await press(dee, /^Rent,/);
    await dee.getByRole("heading", { name: "You rent it" }).waitFor({ timeout: 180_000 });
    await dee.unrouteAll({ behavior: "ignoreErrors" });
  }, 300_000);

  it("someone whose faucet never answers is told after 20 seconds, and the second try works", async () => {
    const eve = await person("eve", 390, 844);
    await eve.goto(agent);
    await eve.locator("#split .btn:enabled").waitFor({ timeout: 120_000 });
    await eve.route(/friendbot/, () => {}); // taken, and never answered
    const t0 = Date.now();
    await press(eve, /^Start a split/);
    await says(eve, "Still waiting for Stellar's faucet. Trying again won't pay twice.", 30);
    expect(Date.now() - t0).toBeGreaterThan(19_000);
    await eve.unroute(/friendbot/);
    await press(eve, "Try again");
    await eve.waitForURL(/\/split\/\d+$/, { timeout: 180_000 });
    // For 16 seconds Stellar says nothing about the payment back. The page looks at the split every 6 seconds, so it finds it gone first.
    let quiet = Infinity;
    await eve.route(/soroban-testnet/, (r) => (/"getTransaction"/.test(r.request().postData() ?? "") && Date.now() < (quiet = Math.min(quiet, Date.now() + 16_000)) ? r.abort("internetdisconnected") : r.continue()));
    await press(eve, /^Leave/);
    await says(eve, "USDC is back");
    await eve.unrouteAll({ behavior: "ignoreErrors" });
  }, 300_000);

  it("somebody on a phone finds the free place without the link, and it is full for both", async () => {
    ben = await person("ben", 390, 844);
    await ben.goto(new URL("/split", link).href);
    const place = ben.locator(`.s-list a[href='${new URL(link).pathname}']`);
    await place.waitFor({ timeout: 90_000 });
    expect(await place.innerText()).toMatch(/2 hours, 1 of 2 in\s+0\.10\s+USDC/);
    await inSight(ben, ben.locator(".s-list").first().locator("a").first(), "free-places");
    await place.click();
    await ben.getByRole("button", { name: /^I'm in/ }).waitFor({ timeout: 90_000 });
    // where a friend pays, too
    const owner = agent.split("/").at(-2)!;
    expect(await ben.locator(".s-what").getByTitle(owner).innerText()).toBe(`${owner.slice(0, 4)}…${owner.slice(-4)}`);
    await ben.locator(".s-what").getByText("Not listed").waitFor({ timeout: 30_000 }); // once the registry is read
    // what it has done so far, and that it can lose, before the button
    await says(ben, "You see every call. It can lose.");
    await ben.locator(".s-holds dt").getByText(/^(After (one call|\d+ calls)|Its first call isn't over)/).waitFor({ timeout: 60_000 });
    await inSight(ben, ben.getByRole("button", { name: /^I'm in/ }), "invitation");
    await press(ben, /^I'm in/);
    await says(ben, "Everyone's in.", 180);
    await says(ana, "Everyone's in.");
  }, 300_000);

  it("the agent's page opens for each of them", async () => {
    for (const p of [ana, ben]) await opens(p);
  }, 300_000);

  it("somebody else finds it full, and buys a place that is for sale", async () => {
    cy = await person("cy");
    await cy.goto(link);
    await says(cy, "It's full.");
    await ana.getByPlaceholder("Price, USDC").fill("0.05");
    await press(ana, "Sell my place");
    await says(cy, "A place is for sale.");
    await inSight(cy, cy.getByRole("button", { name: /^Buy it/ }), "for-sale");
    await cy.goto(new URL("/split", link).href);
    await cy.locator(".s-list a", { hasText: "For sale" }).and(cy.locator(`[href='${new URL(link).pathname}']`)).click({ timeout: 90_000 });
    await press(cy, /^Buy it/);
    await says(cy, "Everyone's in.", 180);
    await says(ana, "Sold, 0.05 USDC.");
    await opens(cy);
  }, 480_000);

  it("both cancel, and each takes a share", async () => {
    await press(cy, "Cancel");
    await says(ben, "1 of 2 want to cancel");
    await press(ben, "Cancel");
    for (const p of [ben, cy]) {
      await says(p, "It was cancelled.");
      await press(p, /^Take your share/);
      await says(p, "USDC is back.");
    }
  }, 480_000);

  it("while its owner's computer is off nobody can pay for it, and a member still gets their money back", async () => {
    const site = new URL(agent).origin;
    await cy.goto(agent);
    await cy.locator("#split .btn").waitFor({ timeout: 120_000 });
    await cy.locator("#split label").first().click();
    await press(cy, /^Start a split/);
    await cy.waitForURL(/\/split\/\d+$/, { timeout: 180_000 });
    await ben.goto(cy.url());
    await ben.getByRole("button", { name: /^I'm in/ }).waitFor({ timeout: 60_000 });

    await new Promise((r) => (server.once("exit", r), server.kill("SIGINT")));
    const off = (p: Page) => p.getByRole("button", { name: "Offline now" }).first();
    await off(ben).waitFor({ timeout: 90_000 });
    expect(await off(ben).isDisabled()).toBe(true);
    await ben.goto(agent);
    await off(ben).waitFor({ timeout: 90_000 });
    expect(await ben.getByRole("button", { name: /^(Rent|Start a split)/ }).count()).toBe(0);
    // somebody who never met this owner can't know about a computer: it isn't in the registry
    const dan = await person("dan");
    await dan.goto(agent);
    await says(dan, "Not for rent here");
    expect(await dan.getByText(/computer is off|Offline now/).count()).toBe(0);
    await ben.goto(`${site}/split`);
    await ben.getByRole("heading", { name: "Start your own" }).waitFor();
    // other owners' agents are in this list too, and may be online; his own split with this owner is in the one below it
    const owner = agent.split("/").at(-2)!;
    await ben.locator(".s-list li", { has: ben.getByTitle(owner), hasText: "Offline now" }).first().waitFor({ timeout: 60_000 });
    expect(await ben.locator(`.s-list a[href*='${owner}'][href*='#split']`).count()).toBe(0);

    await press(cy, /^Leave/);
    await says(cy, "USDC is back.");
  }, 600_000);

  it("no page threw an error", () => expect(broken).toEqual([]));
});
