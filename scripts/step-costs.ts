/**
 * pnpm costs: what each step of Jari costs in network fees right now, and what it would cost with dearer storage.
 * Every number is the network's own simulation of the real call from a real account. Nothing is signed or sent.
 */
import { Keypair, Operation, Address } from "@stellar/stellar-sdk";
import { Role, TESTNET, capsScVal, connect, demoCaps, storagePrice, sv, toUnits, topUpsFor } from "../packages/sdk/src/index.ts";
import { readFileSync } from "node:fs";
import { DEPLOYMENTS } from "./lib.ts";

const d = JSON.parse(readFileSync(DEPLOYMENTS, "utf8"));
const c = connect(d);
const usdc = TESTNET.usdc.sac;
// an owner and a person who both exist on testnet and hold USDC
const all = await c.market.allSubs();
const sub = all.at(-1)!;
const plan = await c.market.plan(sub.plan);
const [owner, person] = [plan.provider, sub.subscriber];
const channel = { payer: person, payee: owner, token: usdc, deposit: toUnits("0.01"), commitKey: Buffer.from(Keypair.random().rawPublicKey()).toString("hex"), plan: plan.id, pricePerCall: 10_000n, refundWait: 3600n };
const steps: { who: "person" | "owner" | "agent"; what: string; op: Parameters<typeof c.chain.cost>[0]; as: string; times: number }[] = [
  { who: "person", what: "set a limit", op: c.market.op("open_channel", c.market.openChannelArgs(channel)), as: person, times: 1 },
  { who: "person", what: "subscribe", op: c.market.op("subscribe", c.market.subscribeArgs(person, plan.id, 1)), as: person, times: 1 },
  { who: "owner", what: "be listed", op: c.registry.op("register", c.registry.registerArgs(owner, { role: Role.Provider, name: "Jari", endpoint: "https://agents.example.com", model: "Qwen3.5-2B, Claude Haiku 5.5", price: 10_000n, runByTeam: false })), as: owner, times: 1 },
  { who: "owner", what: "list a plan", op: c.market.op("list_plan", c.market.listPlanArgs({ provider: owner, token: usdc, name: "Proofreader, by the hour", callsPerPeriod: 30, pricePerPeriod: 500_000n, periodSecs: 3600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 })), as: owner, times: 2 },
  { who: "agent", what: "make a budget", op: Operation.createCustomContract({ address: new Address(person), wasmHash: Buffer.from(d.contracts.budgets.ava.wasmHash, "hex"), salt: Keypair.random().rawPublicKey(), constructorArgs: [sv.address(person), sv.address(owner), sv.address(usdc), capsScVal(demoCaps())] }), as: person, times: 1 },
];
const price = await storagePrice(c.chain);
const xlm = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 2 : 0 });
console.log(`${new Date().toISOString().slice(0, 16)}Z  1 KB for 30 days costs ${xlm(price)} test XLM\n`);
const at = [price, 500, 1500, 4000];
console.log(["".padEnd(24), ...at.map((p) => `${xlm(p)}/KB`.padStart(12)), "top-ups".padStart(12)].join(""));
for (const s of steps) {
  const now = await c.chain.cost(s.op, s.as).then((n) => (Number(n) / 1e7) * s.times, (e: Error) => e.message);
  if (typeof now === "string") {
    console.log(`${s.what.padEnd(24)}  ${now}`);
    continue;
  }
  const scaled = at.map((p) => (now * p) / price);
  // a wallet starts with Friendbot's 10,000, less what it keeps in reserve
  const more = topUpsFor(BigInt(Math.round((scaled[3] * 1.05 - 9_990) * 1e7)));
  console.log([`${s.what}${s.times > 1 ? ` x${s.times}` : ""}`.padEnd(24), ...scaled.map((n) => xlm(n).padStart(12)), String(more ?? "too dear").padStart(12)].join(""));
}
