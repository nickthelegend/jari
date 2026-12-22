/**
 * One trading agent at work. Each step looks at the chain first and then does what is due: open the oldest call that has
 * ended, post a missed one, seal the next one. Nothing depends on what an earlier step believed, so it may be stopped at
 * any moment and started again, here or on another computer that has its folder.
 */
import { randomBytes } from "node:crypto";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  JariError, RECORD, agentsOf, ensureFunded, foldEvents, keep, keptUntil, readAgent, readCalls, sealOf, startOf,
  type AgentRecord, type AgentRef, type Call, type CallMessage, type Hex, type RecordClient,
} from "@jari/sdk";
import type { Prices } from "./prices.js";
import { dueAt, type Agent } from "./rules.js";
import { Store, type Secret } from "./store.js";

/** A call that can't be sealed this long after it was due is left out, and the next one comes at its own time. */
export const GRACE = 900;
/** The entry's storage is paid for this long at a time, once less than half of it is left. */
const KEEP_DAYS = 14;

export interface Parts {
  record: RecordClient;
  prices: Prices;
  store: Store;
  owner: string;
  /** Does the owner's wallet still belong to this computer? */
  isHome: () => Promise<boolean>;
  say: (text: string, tx?: string) => void;
  now?: () => number;
}

export class Trader {
  readonly key: Keypair;
  /** The wallet lives on another computer now: open what was sealed here, seal nothing new. */
  away = false;
  private ref: AgentRef | null = null;
  private keptAt = 0;
  private lastSaid = "";
  private readonly now: () => number;
  constructor(
    readonly agent: Agent,
    readonly p: Parts,
  ) {
    this.key = p.store.key();
    this.now = p.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /** The owner's agent that this key commits for. */
  async find(): Promise<AgentRef | null> {
    const mine = (await this.all()).find((a) => a.signer === this.key.publicKey());
    return (this.ref = mine ? { contract: mine.contract, owner: mine.owner, n: mine.n } : null);
  }
  private all = () => agentsOf(this.p.record.chain, this.p.record.id, this.p.owner, this.now());

  /** Start this agent's record, once. The agent's own account sends and pays; the owner only signs. */
  async open(owner: Keypair): Promise<AgentRef> {
    const { record, say } = this.p;
    if (owner.publicKey() !== this.p.owner) throw new Error("this isn't the owner's key");
    await ensureFunded(record.chain, this.key.publicKey());
    const found = await this.find();
    if (found) return found;
    const n = (await this.all()).length;
    const r = await record.open(this.key, owner, { n, signer: this.key.publicKey(), name: this.agent.name });
    say(`its record is open: number ${n} of ${this.p.owner}`, r.hash);
    return (this.ref = { contract: record.id, owner: this.p.owner, n });
  }

  /**
   * One look at the chain, and whatever is due. Opening comes first and needs no file to be written, so a full disk stops
   * new calls and nothing else. false: this computer has nothing left to do for this agent.
   */
  async step(): Promise<boolean> {
    const { record, say } = this.p;
    const ref = this.ref ?? (await this.find());
    if (!ref) throw new Error("it has no record on chain yet");
    let a = await this.look(ref);

    if (a.unposted) {
      const r = await record.miss(this.key, ref);
      say(`${a.unposted === 1 ? "a call was" : `${a.unposted} calls were`} not opened in time and lost the whole size`, r.hash);
      a = await this.look(ref);
    }
    while (a.open.length && a.open[0].endsAt <= this.now() && (await this.reveal(ref, a))) a = await this.look(ref);

    const { last } = dueAt(this.agent, this.now());
    if (!this.away && (a.lastAt ?? 0) < last && this.now() - last <= GRACE && a.open.length < RECORD.maxOpen) {
      if (await this.p.isHome()) await this.commit(ref, a);
      else {
        this.away = true;
        say("the owner's wallet runs somewhere else now, so nothing new is sealed here");
      }
      a = await this.look(ref);
    }
    await this.save(ref, a);
    if (this.away) return a.open.some((c) => this.secret(c.seal));
    await this.payStorage(ref);
    return true;
  }

  private secret = (seal: Hex) => this.p.store.secrets().find((s) => s.seal === seal);
  private async look(ref: AgentRef): Promise<AgentRecord> {
    const a = await readAgent(this.p.record.chain, ref, this.now());
    if (!a) throw new Error("its record isn't on chain");
    return a;
  }
  /** Said once, not at every look. */
  private once(text: string) {
    if (text !== this.lastSaid) this.p.say((this.lastSaid = text));
  }

  private async commit(ref: AgentRef, a: AgentRecord) {
    const { record, prices, store, say } = this.p;
    const size = (a.account * BigInt(this.agent.sizePct)) / 100n;
    if (size === 0n || size > a.account - a.open.reduce((x, c) => x + c.size, 0n)) return this.once("a call is due, but the account has too little free for it");
    const { coin, up, why } = await this.agent.decide(prices);
    const s: Secret = { index: a.made, coin, up, salt: randomBytes(32).toString("hex"), why, seal: "" };
    s.seal = sealOf({ ...ref, ...s });
    // on the disk first: whoever has this folder can open the call, whatever happens to this program next
    const endsAt = startOf(this.now()) + this.agent.hold;
    try {
      store.saveSealed([...a.open, { index: s.index, endsAt, openBy: endsAt + RECORD.openFor }]);
      store.keep(s);
    } catch (e) {
      throw new Error(`IT SEALS NOTHING NEW: ${store.dir} can't be written, and a call without its salt would lose its whole size (${(e as Error).message})`);
    }
    const r = await record.commit(this.key, { ...ref, index: s.index, seal: s.seal, size, hold: this.agent.hold });
    say(`sealed call ${s.index}`, r.hash);
  }

  /** Open the oldest call. false: not possible yet. */
  private async reveal(ref: AgentRef, a: AgentRecord): Promise<boolean> {
    const { record, prices, say } = this.p;
    const c = a.open[0];
    const s = this.secret(c.seal);
    if (!s) {
      this.once(`call ${c.index} was sealed by another copy of this folder, and only that one can open it`);
      return false;
    }
    if ((await prices.last()) < c.endsAt) return false;
    try {
      const r = await record.reveal(this.key, { ...ref, coin: s.coin, up: s.up, salt: s.salt });
      say(`opened call ${c.index}: ${s.coin} ${s.up ? "up" : "down"}, ${Number(r.returnValue) / 1e7}`, r.hash);
      return true;
    } catch (e) {
      if (!(e instanceof JariError) || e.detail.name !== "NoPrice") throw e;
      this.once(`call ${c.index} has ended, and Reflector has no price for it yet`);
      return false;
    }
  }

  /** Keep a copy of the events, which the public server drops after a week, and line up what the renters have to hear. */
  private async save(ref: AgentRef, a: AgentRecord) {
    const { record, store, say } = this.p;
    store.saveSealed(a.open);
    if (foldEvents(store.events()) === a.chain) return;
    const { calls, events, proven } = await readCalls(record.chain, ref, store.events(), this.now());
    // not proven: the public server is a ledger behind, or older events are gone. The next look tries again
    if (proven) store.saveEvents(events);
    const o = store.outbox();
    for (const c of calls.reverse()) {
      if (c.index < o.next) continue;
      o.next = c.index + 1;
      const s = this.secret(c.seal);
      if (c.state === "sealed" && s) o.waiting.push(this.message(ref, c, s, events.find((e) => e.tx === c.commitTx)!.ledger));
    }
    const open = new Set(a.open.map((c) => c.index));
    o.waiting = o.waiting.filter((m) => {
      if (m.index >= a.made || open.has(m.index)) return true;
      say(`call ${m.index} was opened before the owner's server took it`);
      return false;
    });
    store.saveOutbox(o);
  }
  private message = (record: AgentRef, c: Call, s: Secret, ledger: number): CallMessage => ({
    v: 1, agent: this.agent.name, record, index: c.index, coin: s.coin, up: s.up, salt: s.salt, hash: c.seal, size: String(c.size),
    committedAt: c.committedAt, startsAt: c.startsAt, endsAt: c.endsAt, openBy: c.openBy, commitTx: c.commitTx, ledger, why: s.why,
  });

  private async payStorage(ref: AgentRef) {
    if (this.now() - this.keptAt < 6 * 3600) return;
    const { record, say } = this.p;
    const keys = [record.agentKey(ref.owner, ref.n)];
    const [{ at }] = await keptUntil(record.chain, keys);
    if (at.getTime() / 1000 - this.now() < (KEEP_DAYS / 2) * 86_400) say(`paid for ${KEEP_DAYS} more days of storage`, (await keep(record.chain, this.key, keys, KEEP_DAYS)).hash);
    this.keptAt = this.now();
  }
}
