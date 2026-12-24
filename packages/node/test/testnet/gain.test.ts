/**
 * What the owner's server shows to somebody who rents with "No gain, no rent": a new owner, a new renter and the live record and gain
 * contracts on Stellar testnet. Nothing is stubbed. It waits for a call to start and for the next one to be sealed, so it takes about
 * ten minutes. Before the contract is in deployments/testnet.json, `GAIN_WASM=<file>` puts a copy of that file on testnet for this run.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { GAIN, GainClient, RECORD, buyUsdc, checkCall, connect, ensureFunded, newCalls, sealOf, seeCalls, sv, toUnits, type CallMessage, type RentWith } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findAgents, makeAgent } from "../../src/agents.js";
import { Calls } from "../../src/calls.js";
import { Claude, Spend } from "../../src/claude.js";
import { Desk } from "../../src/desk.js";
import { REPO, localDir } from "../../src/files.js";
import { LocalModel } from "../../src/local-model.js";
import { Owner } from "../../src/owner.js";
import { Proofreader } from "../../src/proofread.js";
import { serve } from "../../src/server.js";
import { deployment } from "../../src/start.js";
import { Weights } from "../../src/weights.js";

const d = deployment();
const c = connect(d);
const [chain, record] = [c.chain, c.record!];
const usdc = (d as unknown as { tokens: { usdc: string } }).tokens.usdc;
const feed = (d.contracts.record as unknown as { feed: string }).feed;
const [owner, signer, renter, stranger] = Array.from({ length: 4 }, () => Keypair.random());
const ref = { contract: record.id, owner: owner.publicKey(), n: 0 };
/** Long enough for the next call to start in it. */
const offer = { secs: 900, price: toUnits("0.1"), floor: GAIN.minFloor };
const weights = new Weights();
const local = new LocalModel(weights);
let gain: GainClient;
let desk: Desk;
let calls: Calls;
let url: string;
let server: ReturnType<typeof serve>;

const until = async (secs: number) => {
  while (Date.now() / 1000 < secs) await new Promise((r) => setTimeout(r, 1000));
};
/** The agent seals a call through the contract, and hands it to the owner's server. */
async function seal(index: number): Promise<CallMessage> {
  const s = { coin: "BTC", up: index % 2 === 0, salt: randomBytes(32).toString("hex") } as const;
  const hash = sealOf({ ...ref, index, ...s });
  const tx = await gain.commit(signer, { owner: ref.owner, n: 0, index, seal: hash, size: RECORD.account / 10n, hold: 1800 });
  const [on] = await gain.calls(ref, index, index + 1);
  const m: CallMessage = { v: 1, agent: "snapback", record: ref, index, ...s, hash, size: String(on.size), committedAt: Math.floor(Date.now() / 1000), startsAt: on.startsAt, endsAt: on.endsAt, openBy: on.openBy, commitTx: tx.hash, ledger: tx.ledger!, why: null };
  expect(await calls.take(m)).toBe(true);
  return m;
}

beforeAll(async () => {
  await Promise.all([owner, signer, renter].map((k) => ensureFunded(chain, k.publicKey())));
  await buyUsdc(chain, renter, toUnits("5"));
  if (c.gain && !process.env.GAIN_WASM) gain = c.gain;
  else {
    if (!process.env.GAIN_WASM) throw new Error("there is no gain contract in deployments/testnet.json, and GAIN_WASM names no file");
    const wasm = readFileSync(process.env.GAIN_WASM);
    await chain.submit(signer, Operation.uploadContractWasm({ wasm }), { label: "upload" });
    const made = await chain.submit(signer, Operation.createCustomContract({ address: new Address(signer.publicKey()), wasmHash: createHash("sha256").update(wasm).digest(), salt: randomBytes(32), constructorArgs: [record.id, c.bond!.id, feed, usdc].map(sv.address) }), { label: "deploy" });
    gain = new GainClient(chain, Address.fromScVal(made.returnValue).toString());
  }
  const [file] = findAgents([resolve(REPO, "agents/snapback")]);
  const agent = makeAgent(file, { local, proof: new Proofreader(local), claude: new Claude(new Spend(resolve(localDir(), "node/spend.json"))) });
  calls = new Calls(owner.publicKey(), (m) => checkCall(chain, m));
  desk = new Desk({ ...c, gain }, new Owner(c, owner, { name: "Test owner", endpoint: "", runByTeam: false, say: () => {} }), [agent], () => {}, undefined, calls);
  server = serve(desk, weights);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await record.open(signer, owner, { n: 0, signer: signer.publicKey(), name: "snapback" });
  await gain.offer(signer, owner, { n: 0, bonded: false, offers: [offer] });
}, 180_000);
afterAll(() => (server?.closeAllConnections(), server?.close()));

describe("what a renter with \"No gain, no rent\" sees", () => {
  let first: CallMessage;
  let pay: RentWith;
  let key: string;
  let endsAt: number;
  const ask = (kp: Keypair, p: RentWith = pay) => seeCalls({ url, info: { owner: owner.publicKey(), market: c.market.id }, agent: "snapback", key: kp, ...p });

  it("comes a second after a call began: not that call, though the server has it and it still runs", async () => {
    first = await seal(0);
    await until(first.startsAt + 1);
    const { returnValue: k } = await gain.rent(renter, { owner: ref.owner, n: 0, offer });
    const r = (await gain.rental({ who: renter.publicKey(), k }))!;
    endsAt = r.endsAt;
    expect(r.startsAt).toBeGreaterThan(first.startsAt);
    expect(first.endsAt).toBeGreaterThan(Date.now() / 1000);
    expect(calls.of("snapback").map((m) => m.index)).toEqual([0]);
    pay = { gain: { who: renter.publicKey(), k } };
    const got = await ask(renter);
    expect(got).toMatchObject({ until: r.endsAt, calls: [] });
    key = got.key;
  }, 900_000);

  it("the next one, sealed and started inside the rental, is theirs", async () => {
    const second = await seal(1);
    expect(second.startsAt).toBeLessThan(endsAt);
    expect((await newCalls(url, key)).calls).toEqual([second]);
    expect((await ask(renter)).calls).toEqual([second]);
  }, 120_000);

  it("nobody else sees anything with it", async () => {
    await expect(ask(stranger)).rejects.toMatchObject({ code: "bad_signature" });
    await expect(ask(stranger, { gain: { who: stranger.publicKey(), k: 0 } })).rejects.toMatchObject({ code: "wrong_agent" });
    await expect(ask(renter, { gain: { who: renter.publicKey(), k: 1 } })).rejects.toMatchObject({ code: "wrong_agent" });
    await expect(ask(renter, { gain: { who: "nobody", k: 0 } })).rejects.toMatchObject({ code: "bad_rental" });
  }, 60_000);
});
