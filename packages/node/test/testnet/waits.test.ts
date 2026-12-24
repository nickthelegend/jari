/** One place that always waits, on Stellar testnet: a new owner, new visitors, real USDC. Nothing is stubbed. About two minutes. */
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdc, connect, ensureFunded, freePlaces, toUnits, type Split } from "@jari/sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { findAgents, makeAgent } from "../../src/agents.js";
import { Claude, Spend } from "../../src/claude.js";
import { REPO, localDir } from "../../src/files.js";
import { LocalModel } from "../../src/local-model.js";
import { Owner } from "../../src/owner.js";
import { Proofreader } from "../../src/proofread.js";
import { deployment } from "../../src/start.js";
import { Waits } from "../../src/waits.js";
import { Weights } from "../../src/weights.js";

const c = connect(deployment());
const said: string[] = [];
const say = (h: { kind: string; text: string }) => void said.push(`${h.kind}: ${h.text}`);
const key = Keypair.random();
const owner = new Owner(c, key, { name: "Test owner", endpoint: "", runByTeam: false, say });
const local = new LocalModel(new Weights());
const [file] = findAgents([resolve(REPO, "agents/trend")]);
const trend = makeAgent(file, { local, proof: new Proofreader(local), claude: new Claude(new Spend(resolve(localDir(), "node/spend.json"))) });
const keeper = (secs?: number) => new Waits(c.split!, owner, trend, say, secs);
const yes = async () => true;
const mine = () => c.split!.mine(owner.address);
const waiting = async () => (await mine()).filter((s) => s.state === "waiting");
async function visitor(): Promise<Keypair> {
  const kp = Keypair.random();
  await ensureFunded(c.chain, kp.publicKey());
  await buyUsdc(c.chain, kp, toUnits(20));
  return kp;
}

beforeAll(async () => {
  await owner.open();
  await owner.sell(trend);
}, 120_000);

describe("one place that always waits", () => {
  const waits = keeper();
  let first: Split;

  it("an owner without USDC reads why nothing waits, once", async () => {
    await waits.keep(yes);
    await waits.keep(yes);
    expect(said.filter((t) => t.startsWith("trouble: Trend: no place of a split waits."))).toHaveLength(1);
    expect(await mine()).toEqual([]);
  }, 60_000);

  it("starts none while the agent is away or full, then one, and leaves it alone", async () => {
    await buyUsdc(c.chain, key, toUnits(20));
    await waits.keep(async () => false);
    expect(await mine()).toEqual([]);
    await waits.keep(yes);
    [first] = await waiting();
    expect(first).toMatchObject({ seats: 2, periods: 1, part: trend.hour.price / 2n, members: [{ address: owner.address }] });
    await waits.keep(yes);
    // as after a restart: another program finds it on the chain
    await keeper().keep(yes);
    expect((await mine()).map((s) => s.id)).toEqual([first.id]);
  }, 90_000);

  it("whoever comes alone finds it, pays one half, and it runs. Then the next one waits", async () => {
    const kp = await visitor();
    const found = freePlaces(await c.split!.all(), kp.publicKey()).find((p) => p.split.id === first.id)!;
    expect(found).toMatchObject({ price: first.part, seller: null });
    await c.split!.join(kp, first.id);
    const now = (await c.split!.split(first.id))!;
    expect(now.state).toBe("running");
    expect((await c.market.sub(now.sub!)).provider).toBe(owner.address);
    await waits.keep(yes);
    expect((await mine()).map((s) => s.state)).toEqual(["running", "waiting"]);
  }, 120_000);

  it("before its time is up it comes back, and another one starts", async () => {
    const [old] = await waiting();
    await c.split!.join(await visitor(), old.id);
    const short = keeper(60);
    await short.keep(yes);
    const [soon] = await waiting();
    await new Promise((r) => setTimeout(r, 32_000));
    await short.keep(yes);
    expect(await c.split!.split(soon.id)).toBeNull();
    const [next] = await waiting();
    expect(next.id).toBeGreaterThan(soon.id);
    expect(said.filter((t) => t.includes(`split ${soon.id}, so 0.05 USDC came back`))).toHaveLength(1);
    await owner.send((k) => c.split!.take(k, next.id));
  }, 180_000);
});
