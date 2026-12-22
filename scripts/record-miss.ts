/**
 * An agent that seals a call and then stays silent, on Stellar testnet. In two parts, because the contract gives it three
 * hours after the end to speak up:
 *
 *   pnpm record:miss           a new owner opens a record, and its agent seals one call of half an hour. Nobody keeps the salt.
 *   pnpm record:miss <owner>   three and a half hours later: a wallet that has nothing to do with it posts the miss.
 *
 * The second part needs only the owner's public address: whoever wants a silent agent's record put right can do it.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { RECORD, ensureFunded, fromUnits, readAgent, readCalls, sealOf, type AgentRef } from "../packages/sdk/src/index.ts";
import { ROOT, jari } from "./lib.ts";

const c = jari();
const record = c.record!;
const iso = (secs: number) => new Date(secs * 1000).toISOString();
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z  ${s}`);
const owner = process.argv[2];
const SIZE = RECORD.account / 10n;

if (!owner) {
  const [boss, agent] = [Keypair.random(), Keypair.random()];
  for (const k of [boss, agent]) await ensureFunded(c.chain, k.publicKey());
  const ref: AgentRef = { contract: record.id, owner: boss.publicKey(), n: 0 };
  const opened = await record.open(agent, boss, { n: 0, signer: agent.publicKey(), name: "silent" });
  say(`a new record, "silent", of ${ref.owner}  ${opened.hash}`);
  const seal = sealOf({ ...ref, index: 0, coin: "BTC", up: true, salt: randomBytes(32).toString("hex") });
  const sealed = await record.commit(agent, { owner: ref.owner, n: 0, index: 0, seal, size: SIZE, hold: RECORD.minHold });
  const call = (await readAgent(c.chain, ref))!.open[0];
  say(`call 0 sealed, ${fromUnits(call.size)} of 10,000 at stake  ${sealed.hash}`);
  say(`it ends at ${iso(call.endsAt)} and can be opened until ${iso(call.openBy)}. After that: pnpm record:miss ${ref.owner}`);
} else {
  const ref: AgentRef = { contract: record.id, owner, n: 0 };
  // too late to open: the record counts it as missed already, but nobody has posted that. The oldest goes first
  const call = (await readCalls(c.chain, ref)).calls.filter((x) => x.state === "missed" && !x.closeTx).at(-1);
  if (!call) {
    const waits = (await readAgent(c.chain, ref))?.open[0];
    throw new Error(waits ? `its agent can still open call ${waits.index}, until ${iso(waits.openBy)}` : "this owner's agent 0 has no missed call that nobody has posted");
  }
  const stranger = Keypair.random();
  await ensureFunded(c.chain, stranger.publicKey());
  const posted = await record.miss(stranger, { owner, n: 0 });
  say(`${stranger.publicKey()} posted the miss  ${posted.hash}`);
  const after = (await readAgent(c.chain, ref))!;
  const { calls, proven } = await readCalls(c.chain, ref);
  const gone = calls.find((x) => x.index === call.index)!;
  if (gone.state !== "missed" || after.missed !== 1 || !proven) throw new Error("the record doesn't show the miss");
  say(`its pretend account: 10,000 before, ${fromUnits(after.account)} after`);
  const at = new Date().toISOString();
  const file = `runs/miss-${at.replace(/[:.]/g, "-")}.json`;
  const data = {
    kind: "jari-miss",
    network: "testnet",
    at,
    note: "Recorded by scripts/record-miss.ts: a throwaway agent of ours sealed one call and never opened it. A wallet that has nothing to do with it posted the miss.",
    record: ref,
    stranger: stranger.publicKey(),
    call: { index: call.index, seal: call.seal, size: call.size, startsAt: iso(call.startsAt), endsAt: iso(call.endsAt), openBy: iso(call.openBy), commitTx: gone.commitTx, missTx: posted.hash },
    account: after.account,
  };
  writeFileSync(`${ROOT}${file}`, `${JSON.stringify(data, (_, v) => (typeof v === "bigint" ? String(v) : v), 1)}\n`);
  say(`saved ${file}`);
}
process.exit(0);
