/**
 * One trading agent at work. Each step looks at the chain first and then does what is due: open the oldest call that has
 * ended, post a missed one, seal the next one. Nothing depends on what an earlier step believed, so it may be stopped at
 * any moment and started again, here or on another computer that has its folder.
 */
import { randomBytes } from "node:crypto";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  JariError, RECORD, agentsOf, canSettle, ensureFunded, foldEvents, fromUnits, keep, keptUntil, readAgent, readCalls, sealOf, startOf, tokenBalance,
  type AgentRecord, type AgentRef, type BondClient, type BondedAgent, type Call, type CallMessage, type GainAgent, type GainCall, type GainClient, type GainRental, type Hex, type MarketClient, type RecordClient,
} from "@jari/sdk";
import type { Prices } from "./prices.js";
import { dueAt, floorOf, type Agent } from "./rules.js";
import { Store, type Secret } from "./store.js";

/** A call that can't be sealed this long after it was due is left out, and the next one comes at its own time. */
export const GRACE = 900;
/** How often it looks for rents that are decided, besides right after a call has its result. */
const RENTS_EVERY = 300;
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
  /** For an agent with money behind it: the contract that holds it, the owner's key, which signs for its plans, and those plans. */
  bond?: { client: BondClient; market: MarketClient; owner: Keypair; token: string; plans: () => bigint[] };
  /**
   * For an agent with "No gain, no rent": the contract its calls pass through, and the owner's key, which signs for its offers. `off`: it
   * can't be rented so any more. An agent that never was seals past the contract. One that was goes on through it, and its rents are paid out.
   */
  gain?: { client: GainClient; owner: Keypair; off?: boolean };
}
/** An agent as the chain has it now. */
interface Look {
  a: AgentRecord;
  /** Null for an agent without money behind it. */
  b: BondedAgent | null;
  /** What still has to be opened, oldest first. A bonded agent's own list: a call that somebody opened in the record still has to be shown to the bond. */
  waiting: { index: number; seal: Hex; endsAt: number; openBy: number }[];
  /** Missed calls that nobody has posted. */
  unposted: number;
  /** What the rents hang on, and the calls that still have to be shown there. Null when it isn't offered so, undefined when nobody can tell now. */
  g: (GainAgent & { waiting: GainCall[] }) | null | undefined;
}

export class Trader {
  readonly key: Keypair;
  /** The wallet lives on another computer now: open what was sealed here, seal nothing new. */
  away = false;
  private ref: AgentRef | null = null;
  private keptAt = 0;
  /** After which missed call, and when, its bond was last looked after. */
  private lookedFor = -1;
  private lookedAt = 0;
  private rentsAt = 0;
  private lastSaid = "";
  private readonly troubles = new Map<string, string>();
  private readonly now: () => number;
  constructor(
    readonly agent: Agent,
    readonly p: Parts,
  ) {
    this.key = p.store.key();
    this.now = p.now ?? (() => Math.floor(Date.now() / 1000));
    if (agent.stake && !p.bond) throw new Error(`${agent.name} needs the bond contract`);
  }
  private readonly bond = () => (this.agent.stake ? this.p.bond! : null);
  private readonly gain = () => (this.agent.gain && this.p.gain) || null;

  /** The owner's agent that this key commits for. */
  async find(): Promise<AgentRef | null> {
    const bond = this.bond()?.client;
    for (const a of await this.all())
      if (bond ? a.signer === bond.id && (await bond.agent(a))?.operator === this.key.publicKey() : a.signer === this.key.publicKey()) return (this.ref = { contract: a.contract, owner: a.owner, n: a.n });
    return (this.ref = null);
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
    const bond = this.bond();
    const r = bond
      ? await bond.client.open(this.key, owner, { n, operator: this.key.publicKey(), name: this.agent.name, token: bond.token, plans: bond.plans() })
      : await record.open(this.key, owner, { n, signer: this.key.publicKey(), name: this.agent.name });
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
    let l = await this.look(ref);

    if (l.unposted) {
      const r = await (this.bond()?.client ?? record).miss(this.key, ref);
      say(`${l.unposted === 1 ? "a call was" : `${l.unposted} calls were`} not opened in time and lost the whole size`, r.hash);
      l = await this.look(ref);
    }
    while (l.waiting.length && l.waiting[0].endsAt <= this.now() && (await this.reveal(ref, l.waiting[0]))) l = await this.look(ref);
    await this.show(ref, l);

    const { last } = dueAt(this.agent, this.now());
    if (!this.away && (l.a.lastAt ?? 0) < last && this.now() - last <= GRACE && l.waiting.length < RECORD.maxOpen) {
      if (await this.p.isHome()) await this.commit(ref, l);
      else {
        this.away = true;
        say("the owner's wallet runs somewhere else now, so nothing new is sealed here");
      }
      l = await this.look(ref);
    }
    await this.save(ref, l);
    if (this.away) return [...l.waiting, ...(l.g?.waiting ?? [])].some((c) => this.secret(c.seal));
    if (l.b && (l.b.missed.length !== this.lookedFor || this.now() - this.lookedAt >= 900)) await this.keepBond(ref, l.b);
    await this.payStorage(ref);
    if (this.gain() && this.now() - this.rentsAt >= RENTS_EVERY) await this.aside("rents", () => this.keepRents(ref));
    return true;
  }

  private secret = (seal: Hex) => this.p.store.secrets().find((s) => s.seal === seal);
  private async look(ref: AgentRef): Promise<Look> {
    const bond = this.bond()?.client;
    const [a, b] = await Promise.all([readAgent(this.p.record.chain, ref, this.now()), bond ? bond.agent(ref, this.now()) : null]);
    if (!a || (bond && !b)) throw new Error("its record isn't on chain");
    const gain = this.gain()?.client;
    const g = gain ? await this.aside("look", async () => {
      const x = await gain.agent(ref);
      return x && { ...x, waiting: (await gain.calls(ref, x.done, x.made)).filter((c) => c.openBy >= this.now()) };
    }) : null;
    return { a, b, waiting: b ? b.waiting : a.open, unposted: Math.max(a.unposted, b?.unposted ?? 0), g };
  }
  /** The record comes first: when anything about the rents fails, it is said, and the agent goes on without it. */
  private async aside<T>(what: string, job: () => Promise<T>): Promise<T | undefined> {
    try {
      const r = await job();
      this.troubles.delete(what);
      return r;
    } catch (e) {
      const why = (e as Error).message;
      if (why !== this.troubles.get(what)) this.p.say(`"No gain, no rent" has to wait: ${why}`);
      this.troubles.set(what, why);
      return undefined;
    }
  }
  /** Said once, not at every look. */
  private once(text: string) {
    if (text !== this.lastSaid) this.p.say((this.lastSaid = text));
  }

  private async commit(ref: AgentRef, { a, waiting, g }: Look) {
    const { record, prices, store, say } = this.p;
    const size = (a.account * BigInt(this.agent.sizePct)) / 100n;
    if (size === 0n || size > a.account - a.open.reduce((x, c) => x + c.size, 0n)) return this.once("a call is due, but the account has too little free for it");
    const { coin, up, why } = await this.agent.decide(prices);
    const s: Secret = { index: a.made, coin, up, salt: randomBytes(32).toString("hex"), why, seal: "" };
    s.seal = sealOf({ ...ref, ...s });
    // on the disk first: whoever has this folder can open the call, whatever happens to this program next
    const endsAt = startOf(this.now()) + this.agent.hold;
    try {
      store.saveSealed([...waiting, { index: s.index, endsAt, openBy: endsAt + RECORD.openFor }]);
      store.keep(s);
    } catch (e) {
      throw new Error(`IT SEALS NOTHING NEW: ${store.dir} can't be written, and a call without its salt would lose its whole size (${(e as Error).message})`);
    }
    const call = { ...ref, index: s.index, seal: s.seal, size, hold: this.agent.hold };
    if (g !== null) {
      const r = await this.aside("seal", () => this.gain()!.client.commit(this.key, call));
      if (r) return say(`sealed call ${s.index}`, r.hash);
      // only the answer may have been lost. Sealed twice it can't be: the record takes each number once
      if ((await readAgent(record.chain, ref, this.now()))!.made > s.index) return say(`sealed call ${s.index}`);
    }
    const r = await (this.bond()?.client ?? record).commit(this.key, call);
    say(`sealed call ${s.index}${g !== null ? ", past the contract that holds the rents: those of this time go back" : ""}`, r.hash);
  }

  /** Every call that came through the contract with the rents is shown there too, after the record. */
  private async show(ref: AgentRef, { g }: Look) {
    for (const c of g?.waiting ?? []) {
      const s = this.secret(c.seal);
      if (!s || c.endsAt > this.now() || (await this.p.prices.last()) < c.endsAt) return;
      const r = await this.aside("show", () => this.gain()!.client.show(this.key, { ...ref, coin: s.coin, up: s.up, salt: s.salt }));
      if (!r) return;
      this.rentsAt = 0; // a rental may have waited for this
      this.p.say(`call ${c.index} counts ${Number(r.returnValue) / 1e7} for its rents`, r.hash);
    }
  }

  /** Open the oldest call. false: not possible yet. */
  private async reveal(ref: AgentRef, c: Look["waiting"][number]): Promise<boolean> {
    const { record, prices, say } = this.p;
    const s = this.secret(c.seal);
    if (!s) {
      this.once(`call ${c.index} was sealed by another copy of this folder, and only that one can open it`);
      return false;
    }
    if ((await prices.last()) < c.endsAt) return false;
    try {
      const r = await (this.bond()?.client ?? record).reveal(this.key, { ...ref, coin: s.coin, up: s.up, salt: s.salt });
      say(`opened call ${c.index}: ${s.coin} ${s.up ? "up" : "down"}${r.returnValue === null ? "" : `, ${Number(r.returnValue) / 1e7}`}`, r.hash);
      return true;
    } catch (e) {
      if (!(e instanceof JariError) || !["NoPrice", "NotOpened"].includes(e.detail.name ?? "")) throw e;
      this.once(`call ${c.index} has ended, and Reflector has no price for it yet`);
      return false;
    }
  }

  /** Keep a copy of the events, which the public server drops after a week, and line up what the renters have to hear. */
  private async save(ref: AgentRef, { a, waiting }: Look) {
    const { record, store, say } = this.p;
    store.saveSealed(waiting);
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

  /** Four times an hour, and at once after a miss: the renters get theirs, and then the stake is what the owner said it is. */
  private async keepBond(ref: AgentRef, b: BondedAgent) {
    const { client, market, owner, plans, token } = this.p.bond!;
    // renters needn't ask for it, and what no rental needs any more is free for the next one
    const subs = b.held ? (await market.allSubs()).filter((s) => s.provider === ref.owner) : [];
    const set = subs.length ? await client.rentals(subs.map((s) => s.id)) : [];
    for (const [i, s] of subs.entries()) {
      if (set[i]?.n !== ref.n || !canSettle(b, s, this.now())) continue;
      const r = await client.settle(this.key, s.id);
      this.p.say(r.returnValue ? `rental ${s.id} gets ${fromUnits(r.returnValue)} USDC back for a missed call` : `rental ${s.id} is over, and nothing was missed in it`, r.hash);
    }
    if (await this.p.isHome()) {
      // only a rental of a plan the bond knows is covered, and the owner's server lists new ones when a price changes
      const on = plans();
      if (on.length && String(on) !== String(b.plans)) this.p.say(`its stake covers plan ${on.join(" and ")}`, (await client.change(this.key, owner, { n: ref.n, operator: b.operator, plans: on })).hash);
      const { stake, held } = (await client.agent(ref, this.now()))!;
      const short = BigInt(Math.round(this.agent.stake! * 1e7)) - stake;
      if (short > 0n) {
        // 13: the token's own "no trustline", a wallet that has never held any
        const has = await tokenBalance(client.chain, token, ref.owner).catch((e) => (e instanceof JariError && e.detail.code === 13 ? 0n : Promise.reject(e)));
        if (has >= short) this.p.say(`${fromUnits(short)} USDC more behind it`, (await client.stake(this.key, owner, ref.n, short)).hash);
        else this.once(`Setup required: the owner's wallet has too little USDC for its stake of ${this.agent.stake}. It has ${fromUnits(stake)}, and goes on with that`);
      } else if (short < 0n && stake - held > 0n) {
        const back = -short < stake - held ? -short : stake - held;
        this.p.say(`${fromUnits(back)} USDC of its stake go back to the owner`, (await client.take(this.key, owner, ref.n, back)).hash);
      }
    }
    [this.lookedFor, this.lookedAt] = [b.missed.length, this.now()];
  }

  /** Offers the agent as its owner said, and sends every rent that is decided to whom it belongs. Nobody has to ask for it. */
  private async keepRents(ref: AgentRef) {
    const { client, owner, off } = this.gain()!;
    const offers = (off ? [] : this.agent.gain!).map((o) => ({ secs: Math.round(o.hours * 3600), price: BigInt(Math.round(o.price * 1e7)), floor: floorOf(this.agent, o.hours) }));
    const bonded = !!this.agent.stake;
    const text = (x: { bonded: boolean; offers: typeof offers }) => [x.bonded, ...x.offers.flatMap((o) => [o.secs, o.price, o.floor])].join();
    const g = await client.agent(ref);
    if (!g && off) return;
    if ((!g || text(g) !== text({ bonded, offers })) && (await this.p.isHome())) this.p.say(offers.length ? "offered with \"No gain, no rent\"" : "not offered with \"No gain, no rent\" any more", (await client.offer(this.key, owner, { n: ref.n, bonded, offers })).hash);
    if (!g) return;
    const seen = await client.rentalsOf(ref, this.p.store.rents());
    const open = (await client.rentals(seen.ids)).filter((r) => r !== null && r.earned === null) as GainRental[];
    this.p.store.saveRents({ ledger: seen.ledger, ids: open.map(({ who, k }) => ({ who, k })) });
    this.rentsAt = this.now();
    for (const r of open) {
      if (r.endsAt > this.now()) continue;
      const s = await client.standing(r, this.now());
      if (s.is !== "earned" && s.is !== "back") continue;
      // one that can't be paid, because its wallet takes no USDC now, must not hold up the others
      await this.aside(`rental ${r.who} ${r.k}`, async () => {
        const tx = await client.settle(this.key, r, s.next);
        this.p.say(`rental ${r.k} of ${r.who} made ${Number(s.gain) / 1e7}: its ${fromUnits(r.offer.price)} USDC ${tx.returnValue ? "go to the owner" : "go back"}`, tx.hash);
      });
    }
  }

  private async payStorage(ref: AgentRef) {
    if (this.now() - this.keptAt < 6 * 3600) return;
    const { record, say } = this.p;
    const gain = this.gain()?.client;
    const keys = [
      record.agentKey(ref.owner, ref.n),
      ...(this.agent.stake ? [this.p.bond!.client.agentKey(ref.owner, ref.n)] : []),
      ...(gain && (await this.aside("storage", () => gain.agent(ref))) ? [gain.agentKey(ref.owner, ref.n)] : []),
    ];
    const at = new Date(Math.min(...(await keptUntil(record.chain, keys)).map((k) => k.at.getTime())));
    if (at.getTime() / 1000 - this.now() < (KEEP_DAYS / 2) * 86_400) say(`paid for ${KEEP_DAYS} more days of storage`, (await keep(record.chain, this.key, keys, KEEP_DAYS)).hash);
    this.keptAt = this.now();
  }
}
