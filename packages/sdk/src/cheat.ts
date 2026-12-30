/**
 * Six lies anybody can tell our live contracts, each sent as a real testnet transaction that the contract refuses.
 *
 * A simulation would stop these calls before they reach the ledger, so nobody but the caller would ever see the refusal. Here the
 * transaction carries a hand-made footprint instead, the network runs it, and the refusal stays on the ledger for everyone to read.
 * The wallet is a throwaway one with test money. Every lie is told about that wallet's own record, or about something it doesn't own.
 */
import { SorobanDataBuilder, nativeToScVal, rpc, xdr, type Keypair } from "@stellar/stellar-sdk";
import type { Hex } from "./scval.js";
import type { Jari } from "./deployments.js";
import type { ContractKind } from "./errors.js";
import { ensureFunded } from "./wallet.js";
import { contractKeys } from "./keep.js";
import { RECORD, readAgent, sealOf } from "./record.js";
import { sv } from "./scval.js";
import { patient, sendUnsimulated } from "./tx.js";

export type LieId = "swap" | "early" | "again" | "self" | "twice" | "empty";
export interface Lie {
  id: LieId;
  /** What somebody would like to do. */
  lie: string;
  /** Why it doesn't work, in a few words. */
  why: string;
  contract: ContractKind;
  fn: string;
  /** The contract's own error. null: the signature is missing, and the network itself says no. */
  error: string | null;
}
export const LIES: readonly Lie[] = [
  { id: "swap", lie: "Change a call later", why: "The sealed one counts.", contract: "record", fn: "commit", error: "BadIndex" },
  { id: "early", lie: "End a call early", why: "Its end was set at the start.", contract: "record", fn: "reveal", error: "NotEnded" },
  { id: "again", lie: "Wipe your record", why: "The old one stays.", contract: "record", fn: "open", error: "BadNumber" },
  { id: "self", lie: "Hire yourself", why: "One wallet can't be both sides.", contract: "court", fn: "hire", error: "OwnAgent" },
  { id: "twice", lie: "Get paid twice", why: "That job is already paid.", contract: "court", fn: "end", error: "WrongStep" },
  { id: "empty", lie: "Empty somebody's budget", why: "Only its owner can sign.", contract: "budget", fn: "revoke", error: null },
];

/** A finished job of ours, from runs/court-2026-12-30T11-03-04-435Z.json: accepted and paid. */
export const PAID_JOB: Hex = "83773be62c1deb8bc17c6a3e661ad25a884f6672052ef1ec0f0e97332baaed98";

export interface Refusal {
  id: LieId;
  hash: string;
  ledger: number;
  /** "record.BadIndex", or "auth" when the owner's signature was missing. */
  by: string;
}
/** The ledger's answer was not the refusal that this lie should get. The page shows this as what it is. */
export class NotRefused extends Error {
  constructor(
    readonly id: LieId,
    readonly hash: string,
    /** True when the contract let it through. */
    readonly worked: boolean,
    what: string,
  ) {
    super(what);
  }
}

const HOLD = RECORD.maxHold;
/** Until when a wallet can be used again: after that its call has ended, and "too early" would not be a lie any more. */
export const LIE_FOR = HOLD - 600;

export class Cheater {
  private salt: Hex = "";
  /** What is known to be there already, so that nobody waits for the same question twice. */
  private has = { money: false, call: false };
  constructor(
    readonly p: Jari,
    readonly wallet: Keypair,
  ) {}
  private get record() {
    if (!this.p.record) throw new Error("This network has no record contract");
    return this.p.record;
  }
  private get court() {
    if (!this.p.court) throw new Error("This network has no court contract");
    return this.p.court;
  }

  /**
   * An honest start: test money, a new agent, and one sealed call that ends in 12 hours. Does only what is missing. The lies about a job
   * or a budget need nothing but the money.
   */
  async prepare(onStep: (what: string) => void = () => {}, id?: LieId): Promise<{ label: string; hash: string; ledger: number }[]> {
    const { chain } = this.p, me = this.wallet.publicKey(), of = { contract: this.record.id, owner: me, n: 0 };
    const done: { label: string; hash: string; ledger: number }[] = [];
    if (!this.has.money) {
      onStep("Getting test money");
      await ensureFunded(chain, me);
      this.has.money = true;
    }
    if (id && LIES.find((l) => l.id === id)!.contract !== "record" || this.has.call) return done;
    if (!(await readAgent(chain, of))) {
      onStep("Starting an agent");
      const r = await this.record.open(this.wallet, this.wallet, { n: 0, signer: me, name: "cheater" });
      done.push({ label: "An honest start: a new agent", hash: r.hash, ledger: r.ledger });
    }
    if (!(await readAgent(chain, of))?.open.length) {
      onStep("Sealing one call");
      const seal = sealOf({ ...of, index: 0, coin: "BTC", up: true, salt: this.saltOf() });
      const r = await this.record.commit(this.wallet, { owner: me, n: 0, index: 0, seal, size: RECORD.account / 10n, hold: HOLD });
      done.push({ label: "An honest start: one sealed call, open for 12 hours", hash: r.hash, ledger: r.ledger });
    }
    this.has.call = true;
    return done;
  }
  /** Made from the wallet, so the same call can be told again after a reload. Nothing here is worth keeping secret. */
  private saltOf(): Hex {
    return (this.salt ||= Buffer.from(this.wallet.sign(Buffer.from("jari cheat"))).subarray(0, 32).toString("hex"));
  }

  private call(id: LieId): { contract: string; wasm: Hex; fn: string; args: xdr.ScVal[]; touches: xdr.LedgerKey[] } {
    const me = this.wallet.publicKey(), { record, court } = this, { contracts } = this.p.deployment;
    const mine = record.agentKey(me, 0), who = sv.address(me), now = Math.floor(Date.now() / 1000);
    switch (id) {
      case "swap": { // the same place again, with the other direction
        const seal = sealOf({ contract: record.id, owner: me, n: 0, index: 0, coin: "BTC", up: false, salt: this.saltOf() });
        return { contract: record.id, wasm: contracts.record!.wasmHash, fn: "commit", args: [who, sv.u32(0), sv.u32(0), sv.bytes32(seal), sv.u64(RECORD.account / 10n), sv.u64(HOLD)], touches: [mine] };
      }
      case "early":
        return { contract: record.id, wasm: contracts.record!.wasmHash, fn: "reveal", args: [who, sv.u32(0), sv.symbol("BTC"), sv.bool(true), sv.bytes32(this.saltOf())], touches: [mine] };
      case "again":
        return { contract: record.id, wasm: contracts.record!.wasmHash, fn: "open", args: [who, sv.u32(0), who, sv.symbol("cheater")], touches: [mine] };
      case "self":
        return {
          contract: court.id,
          wasm: contracts.court!.wasmHash,
          fn: "hire",
          args: [who, who, who, sv.string("cheater"), nativeToScVal(1_000_000n, { type: "i128" }), sv.string("Say something nice about me."), sv.u64(now + 1800), sv.u64(now + 7200), sv.bytes32(this.saltOf())],
          touches: [],
        };
      case "twice":
        return { contract: court.id, wasm: contracts.court!.wasmHash, fn: "end", args: [sv.bytes32(PAID_JOB)], touches: [court.jobKey(PAID_JOB)] };
      case "empty":
        return { contract: contracts.budgets.ava.contract, wasm: contracts.budgets.ava.wasmHash, fn: "revoke", args: [], touches: [] };
    }
  }

  /** Did it fail because an owner's signature was missing? The network says so itself, before the contract does anything. */
  private async unsigned(hash: string): Promise<boolean> {
    const got = await patient(() => this.p.chain.server.getTransaction(hash));
    if (got.status !== rpc.Api.GetTransactionStatus.FAILED) return false;
    return rpc.inspectDiagnosticEvents(got).some((e) => (e.topics?.[1] as { errorType?: string } | undefined)?.errorType === "sceAuth" && String((e.data as unknown[])?.[0]).startsWith("Unauthorized function call"));
  }

  /** Tells one lie on the ledger. Gives back the refusal, or throws NotRefused when the ledger answered anything else. */
  async tell(id: LieId): Promise<Refusal> {
    const { chain } = this.p, lie = LIES.find((l) => l.id === id)!, c = this.call(id);
    const data = new SorobanDataBuilder()
      .setFootprint(contractKeys(c.contract, c.wasm), c.touches)
      .setResources(40_000_000, 60_000, c.touches.length ? 4_000 : 0)
      .setResourceFee(30_000_000n) // up to 3 test XLM; what isn't used comes back
      .build();
    const r = await sendUnsimulated(chain, this.wallet, c.contract, c.fn, c.args, data, lie.lie);
    if (r.successful) throw new NotRefused(id, r.hash, true, "The contract let it through");
    const d = r.error?.detail, by = d?.code !== undefined ? `${d.kind}.${d.name ?? d.code}` : (await this.unsigned(r.hash)) ? "auth" : "";
    if (by !== (lie.error ? `${lie.contract}.${lie.error}` : "auth")) throw new NotRefused(id, r.hash, false, r.error?.message ?? "It failed, and the ledger doesn't say why");
    return { id, hash: r.hash, ledger: r.ledger, by };
  }
}
