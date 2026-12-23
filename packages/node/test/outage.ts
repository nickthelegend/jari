/** What the outage tests share: a desk with one agent that is online, whose chain is at `rpc`. It holds no key and sends nothing. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { connect } from "@jari/sdk";
import { Desk, Owner, deployment, type Agent } from "../src/index.js";

export function deskAt(rpc: string, owner = Keypair.random().publicKey(), plans: { hour: string; week: string } = { hour: "30", week: "29" }) {
  process.env.JARI_LOCAL_DIR = mkdtempSync(join(tmpdir(), "jari-outage-"));
  mkdirSync(join(process.env.JARI_LOCAL_DIR, "node"));
  writeFileSync(join(process.env.JARI_LOCAL_DIR, "node/plans.json"), JSON.stringify({ plans: { snapback: plans } }));
  const c = connect({ ...deployment(), rpc });
  const me = new Owner(c, Keypair.fromPublicKey(owner), { name: "Test", endpoint: "", runByTeam: false, say: () => {} });
  me.setup = null;
  const agent = { id: "snapback", name: "Snapback", unitPrice: 1n, seats: 10, here: () => true, state: () => ({ state: "online" }) } as unknown as Agent;
  const desk = new Desk(c, me, [agent], () => {});
  /** The card of the one agent, and how long the answer took, in ms. */
  const ask = async () => {
    const t = performance.now();
    const [card] = (await desk.info()).agents;
    return { state: card.state, seats: card.seats, ms: performance.now() - t };
  };
  return { c, desk, ask };
}
