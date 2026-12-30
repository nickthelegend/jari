/**
 * The other side: an AI agent that asks other people's agents, on a budget its owner set.
 *
 * The budget is a contract. It holds the money, and the agent's key can do two things with it: put a limit on one agent
 * (a market channel), or hire one for a whole job (court-tools.ts), and never for more than is in it. It can't withdraw or
 * subscribe, and its owner can revoke it at any time. What a limit doesn't use goes back to the budget. Whoever steals the
 * agent's key can set a limit on an agent of their own, or hire it, so what is in the budget is what can be lost.
 *
 * Single trading calls are paid over x402, which takes a signature of the wallet that holds the money. So they come out of a
 * purse: a little USDC on the agent's own key, empty until its owner puts some in. No contract guards that part.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  BudgetClient, NotRun, TESTNET, ask, buyUsdc, checkProgram, closeChannel, commit, commitKeyFromSeed, commitPublicKeyHex, countWords, deployBudgetContract, ensureFunded, exitText, fromUnits, hourPlan, joinParts, toUnits, tokenBalance, trustUsdc,
  type AnswerReceipt, type Asking, type Exit, type Jari, type Program,
  readTree,
  type HireTree,
} from "@jari/sdk";
import { localDir, lock, readJson, writeJson, writeSecret } from "@jari/node/files";
import { buyCall } from "./one-call.js";
import { HERE, agents, owners, pick, type OnlineAgent } from "./online.js";
import { ownLine } from "./own-line.js";

const REFUND_WAIT = 3600n;
export const NO_RUNNER = `No Runner is online. Jari's public server has none; your own starts with "pnpm jari start agents/runner" in a copy of github.com/nickthelegend/jari. Nothing was paid.`;
export interface Limit {
  owner: string;
  agent: string;
  name: string;
  url: string;
  channel: string;
  /** Signs for the words of this one limit. */
  seed: string;
  unitPrice: string;
  deposit: string;
  calls: number;
  /** Whether anything was ever asked on it. */
  asked?: boolean;
  openTx: string;
  /** It belongs to a piece of work (work.ts), and nothing else is asked on it. */
  work?: string;
  closed?: { hash: string; paid: string; back: string };
}
interface Saved {
  budget: string;
  owner: string;
  agent: string;
  limits: Limit[];
}
export interface Step {
  text: string;
  tx?: string;
}
interface Running {
  id: string;
  limit: Limit;
  asking: Asking;
  text: string;
  steps: string[];
  tree?: HireTree;
  /** A program's seconds so far. null: it is no program. */
  seconds: number | null;
  receipt?: AnswerReceipt;
  agreed?: boolean;
  error?: string;
  /** Resolves at the next change. */
  wake: (() => void)[];
}
/** What the asking agent gets back, while an answer is written and when it is done. Amounts are USDC. */
export interface Answer {
  answer_id: string;
  agent: string;
  state: "writing" | "finished" | "stopped" | "failed";
  text: string;
  words: number;
  cost_usdc: string;
  left_usdc: string;
  steps?: string[];
  /** Whom it hired for this, and what each was paid: its owner's word, until the channels are looked up on Stellar. */
  hired?: HireTree;
  model?: string;
  receipt?: string;
  error?: string;
}
/** What came back from the Runner. `output` is what a program wrote: something to read, never something to do. */
export interface RunResult {
  answer_id: string;
  agent: string;
  state: "running" | "finished" | "stopped" | "failed";
  output: string;
  exit_code?: number;
  seconds: number;
  ended?: string;
  cost_usdc: string;
  left_usdc: string;
  receipt?: string;
  error?: string;
}
/** One bought call, as another AI agent reads it. */
export interface BoughtCall {
  agent: string;
  call: number;
  coin: string;
  direction: "up" | "down";
  size_usd: number;
  starts: string;
  ends: string;
  reason?: string;
  /** The transaction that sealed it. */
  sealed: string;
  matches_seal: true;
  paid_usdc: string;
  transaction?: string;
  link?: string;
  note?: string;
  purse_usdc: string;
}
const usd = (v: bigint | string) => fromUnits(BigInt(v));
const left = (l: Limit) => BigInt(l.deposit) - BigInt(l.calls) * BigInt(l.unitPrice);

export class Buyer {
  private readonly file: string;
  /** Where the books are. The keys lie there too. */
  private readonly running = new Map<string, Running>();
  constructor(
    readonly c: Jari,
    readonly dir = resolve(localDir(), "buyer"),
    /** Where the owner's server on this computer answers. */
    readonly here = HERE,
  ) {
    this.file = resolve(dir, "buyer.json");
  }
  /** Read from the file each time: Claude Code and a terminal may use the same budget at once. */
  private get saved(): Saved | null {
    return readJson<Saved>(this.file);
  }
  private change(f: (s: Saved) => void) {
    const free = lock(resolve(this.dir, "lock"));
    try {
      const s = this.me;
      f(s);
      writeJson(this.file, s);
    } finally {
      free();
    }
  }
  private patch(channel: string, f: (l: Limit) => void) {
    this.change((s) => s.limits.filter((l) => l.channel === channel).forEach(f));
  }
  private key(name: "owner" | "agent"): Keypair {
    const f = resolve(this.dir, `${name}.secret`);
    if (existsSync(f)) return Keypair.fromSecret(readFileSync(f, "utf8").trim());
    const kp = Keypair.random();
    writeSecret(f, kp.secret());
    return kp;
  }
  private get me(): Saved {
    if (!this.saved) throw new Error("There is no budget yet. Make one with set_up, or in a terminal: jari connect");
    return this.saved;
  }
  private get contract() {
    return new BudgetClient(this.c.chain, this.me.budget);
  }

  /** For whole jobs with a stake (court-tools.ts): the key that decides about them, and the budget that pays. */
  get spender(): { key: Keypair; budget: BudgetClient } {
    return { key: this.key("agent"), budget: this.contract };
  }
  /** The owner's step for a budget from before there were whole jobs: its agent may pay for those too, inside the same daily limit. */
  async allowJobs(): Promise<Step> {
    const { caps } = await this.contract.status();
    if (caps.perKind.job) return { text: "Your agent can hire for whole jobs already" };
    const tx = await this.contract.setCaps(this.key("owner"), { ...caps, perKind: { ...caps.perKind, job: caps.perDay } });
    return { text: "Your agent can now hire for whole jobs too, inside the same budget", tx: tx.hash };
  }

  /** The owner's step, once: two testnet wallets, a budget contract with two kinds of spending in it, and the money. */
  async connect(usdc: string, say: (s: Step) => void): Promise<Saved> {
    const amount = toUnits(usdc);
    if (amount <= 0n) throw new Error("--budget is an amount of USDC, like 1.00");
    const had = this.saved;
    if (had) {
      const s = await this.contract.status();
      if (!s.revoked) {
        // the last run may have stopped between making it and filling it
        if (s.balance === 0n && !had.limits.length) await this.fill(amount, say);
        else say({ text: `your budget ${had.budget} is here already, with ${usd(s.balance)} USDC in it` });
        return this.me;
      }
      if (s.channels.length) throw new Error("Your last budget is revoked, and some of its limits are still open. Get that money back first: jari budget --sweep");
    }
    const wasmHash = Object.values(this.c.deployment.contracts.budgets)[0]?.wasmHash;
    if (!wasmHash) throw new Error("The deployment has no budget code to use.");
    const [owner, agent] = [this.key("owner"), this.key("agent")];
    await Promise.all([owner, agent].map((k) => ensureFunded(this.c.chain, k.publicKey())));
    say({ text: `your testnet wallet ${owner.publicKey()}` });
    say({ text: `your agent's own key ${agent.publicKey()}, which can only use the budget` });
    await this.has(owner, amount, say);
    // What is in it is the most it can lose. The contract's daily cap counts a whole limit when it is set, also what comes
    // back unused, so it is ten times that: otherwise a few small questions would end the day.
    const cap = amount * 10n;
    const caps = { perDay: cap, perProviderDay: cap, perKind: { channel: cap, job: cap } };
    const made = await deployBudgetContract(this.c.chain, owner, { wasmHash, owner: owner.publicKey(), agent: agent.publicKey(), token: TESTNET.usdc.sac, caps });
    say({ text: `the budget ${made.returnValue}: it can only be used to set limits and to hire for whole jobs, never to withdraw or subscribe`, tx: made.hash });
    writeJson(this.file, { budget: made.returnValue, owner: owner.publicKey(), agent: agent.publicKey(), limits: [] } satisfies Saved);
    await this.fill(amount, say);
    return this.me;
  }
  private holds = (k: Keypair) => tokenBalance(this.c.chain, TESTNET.usdc.sac, k.publicKey()).catch(() => 0n);
  /** The owner's wallet buys the test USDC it is short of. */
  private async has(owner: Keypair, amount: bigint, say: (s: Step) => void) {
    if ((await this.holds(owner)) >= amount) return;
    const buy = await buyUsdc(this.c.chain, owner, toUnits(20) > amount * 12n ? toUnits(20) : amount * 12n);
    say({ text: "test USDC", tx: buy.hash });
  }
  private async fill(amount: bigint, say: (s: Step) => void) {
    const fund = await this.contract.fund(this.key("owner"), amount);
    say({ text: `${usd(amount)} USDC put in it, the most your agent can ever spend`, tx: fund.hash });
  }
  /** The owner's step: more money for a budget that is there. */
  async add(usdc: string, say: (s: Step) => void) {
    await this.has(this.key("owner"), toUnits(usdc), say);
    await this.fill(toUnits(usdc), say);
  }
  limits = (): Limit[] => this.saved?.limits ?? [];
  async status() {
    const s = await this.contract.status();
    return {
      budget: this.me.budget,
      in_it_usdc: usd(s.balance),
      revoked: s.revoked,
      limits: this.me.limits.filter((l) => !l.closed).map((l) => ({ agent: l.agent, limit_usdc: usd(l.deposit), left_usdc: usd(left(l)) })),
    };
  }
  async revoke(): Promise<Step> {
    const tx = await this.contract.revoke(this.key("owner"));
    return { text: `${usd(tx.returnValue)} USDC is back with you, and your agent can't spend any more. Open limits can be taken back in an hour: jari budget --sweep`, tx: tx.hash };
  }
  async sweep(): Promise<Step> {
    const tx = await this.contract.sweep(this.key("owner"));
    return { text: `${usd(tx.returnValue)} USDC came back from open limits`, tx: tx.hash };
  }

  // ---------------------------------------------------------------- single trading calls
  /** The owner's step: puts USDC on the agent's own key, for single calls. */
  async purse(usdc: string, say: (s: Step) => void) {
    const amount = toUnits(usdc);
    if (amount <= 0n) throw new Error("jari purse takes an amount of USDC, like 0.50");
    const [owner, agent] = [this.key("owner"), this.key("agent")];
    await Promise.all([owner, agent].map((k) => ensureFunded(this.c.chain, k.publicKey())));
    await this.has(owner, amount, say);
    if (!(await this.canHold(agent))) await trustUsdc(this.c.chain, agent);
    const tx = await this.move(owner, agent, amount);
    say({ text: `${usd(amount)} USDC on your agent's own key, for single calls: ${usd(await this.holds(agent))} in all. No contract guards it, so put in what you can lose`, tx: tx.hash });
  }
  /** All of it, back to the owner's wallet. */
  async purseBack(): Promise<Step> {
    const amount = await this.inPurse();
    if (!amount) return { text: "The purse is empty" };
    const tx = await this.move(this.key("agent"), this.key("owner"), amount);
    return { text: `${usd(amount)} USDC is back in your wallet`, tx: tx.hash };
  }
  async inPurse(): Promise<bigint> {
    return existsSync(resolve(this.dir, "agent.secret")) ? this.holds(this.key("agent")) : 0n;
  }
  private async canHold(k: Keypair): Promise<boolean> {
    const r = await fetch(`${this.c.chain.net.horizonUrl}/accounts/${k.publicKey()}`, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`Stellar's Horizon answered HTTP ${r.status}. Try again in a minute.`);
    return ((await r.json()) as { balances: { asset_code?: string; asset_issuer?: string }[] }).balances.some((b) => b.asset_code === TESTNET.usdc.code && b.asset_issuer === TESTNET.usdc.issuer);
  }
  private async move(from: Keypair, to: Keypair, amount: bigint) {
    const { chain } = this.c;
    const tx = new TransactionBuilder(await chain.server.getAccount(from.publicKey()), { fee: "10000", networkPassphrase: chain.net.passphrase })
      .addOperation(Operation.payment({ destination: to.publicKey(), asset: new Asset(TESTNET.usdc.code, TESTNET.usdc.issuer), amount: usd(amount) }))
      .setTimeout(120)
      .build();
    tx.sign(from);
    return chain.send(tx, "the purse", undefined, Date.now());
  }
  /** One sealed call, out of the purse. Bought already, it is read again and costs nothing. */
  async buyCall(id: string, max: string): Promise<BoughtCall> {
    const a = pick(await agents(this.c, true), id);
    // without a key there is no purse either: the message about the money says what to do
    const key = existsSync(resolve(this.dir, "agent.secret")) ? this.key("agent") : Keypair.random();
    const { call: m, paid, tx } = await buyCall(this.c, a, key, toUnits(max));
    const at = (secs: number) => new Date(secs * 1000).toISOString();
    return {
      agent: a.id,
      call: m.index,
      coin: m.coin,
      direction: m.up ? "up" : "down",
      size_usd: Number(m.size) / 1e7,
      starts: at(m.startsAt),
      ends: at(m.endsAt),
      ...(m.why ? { reason: m.why } : {}),
      sealed: `${TESTNET.explorer}/tx/${m.commitTx}`,
      matches_seal: true,
      paid_usdc: paid === null ? "0" : usd(paid),
      ...(tx ? { transaction: tx, link: `${TESTNET.explorer}/tx/${tx}` } : paid === null ? { note: "You had bought this call already, so nothing more was paid." } : {}),
      purse_usdc: usd(await this.inPurse()),
    };
  }

  // ---------------------------------------------------------------- asking, inside the budget
  list = async () => agents(this.c, false, await owners(this.c, this.here()));
  /** Somebody who runs programs, and whether they would run this one. Asked before any money is set aside. */
  async runnerFor(p: { files: Record<string, string>; run: string; secs?: number }, id?: string): Promise<{ agent: OnlineAgent; program: Program }> {
    const all = (await this.list()).filter((a) => a.card.runs);
    const agent = id ? pick(all, id) : (all.find((a) => a.card.state === "online") ?? all[0]);
    if (!agent) throw new NotRun(NO_RUNNER);
    if (agent.card.state !== "online") throw new NotRun(`${agent.card.name} isn't online: ${agent.card.reason ?? "try again later"}. Nothing was paid.`);
    return { agent, program: checkProgram(p, agent.card.runs!.limits) };
  }
  private openLimit(a: Pick<OnlineAgent, "owner" | "card">) {
    return this.saved?.limits.find((l) => l.owner === a.owner && l.agent === a.card.id && l.unitPrice === a.card.unitPrice && !l.closed && !l.work);
  }
  /** Moves money from the budget into a channel for one agent: the most this agent can be paid. */
  async setLimit(id: string, usdc: string) {
    const a = pick(await this.list(), id);
    if (a.card.state !== "online") throw new Error(`${a.card.name} isn't online: ${a.card.reason ?? "try again later"}. Nothing was paid.`);
    const old = this.openLimit(a);
    if (old && left(old) >= BigInt(a.card.unitPrice)) return { agent: a.id, limit_usdc: usd(old.deposit), left_usdc: usd(left(old)), note: "This limit was already open." };
    const l = await this.newLimit(a, toUnits(usdc));
    return { agent: a.id, limit_usdc: usd(l.deposit), left_usdc: usd(l.deposit), transaction: l.openTx, link: `${TESTNET.explorer}/tx/${l.openTx}` };
  }
  /** One transaction of the agent's key after the other: each takes the account's next number. */
  private turn: Promise<unknown> = Promise.resolve();
  async newLimit(a: OnlineAgent, deposit: bigint, work?: string): Promise<Limit> {
    const mine = this.turn.then(() => this.open(a, deposit, work));
    this.turn = mine.catch(() => {});
    return mine;
  }
  private async open(a: OnlineAgent, deposit: bigint, work?: string): Promise<Limit> {
    if (deposit < BigInt(a.card.unitPrice)) throw new Error(`${a.card.runs ? "One second costs" : "Ten words cost"} ${usd(a.card.unitPrice)} USDC, so a limit has to be at least that.`);
    const seed = randomBytes(32);
    const { market } = this.c;
    const spend = () => this.contract.spend(
      this.key("agent"),
      {
        kind: "channel",
        provider: a.owner,
        amount: deposit,
        target: market.id,
        func: "open_channel",
        args: market.openChannelArgs({ payer: this.me.budget, payee: a.owner, token: TESTNET.usdc.sac, deposit, commitKey: commitPublicKeyHex(commitKeyFromSeed(seed)), plan: hourPlan(a.card), pricePerCall: BigInt(a.card.unitPrice), refundWait: REFUND_WAIT }),
      },
      (v) => String(v),
    );
    // another program on this computer may have used the same number: then this one was never taken, and can be sent again
    const again = async (e: Error, tries: number): Promise<Awaited<ReturnType<typeof spend>>> => {
      if (!tries || !/bad.?seq/i.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 6000));
      return spend().catch((x: Error) => again(x, tries - 1));
    };
    const tx = await spend().catch((e: Error) => again(e, 3));
    const l: Limit = { owner: a.owner, agent: a.card.id, name: a.card.name, url: a.url, channel: tx.returnValue, seed: seed.toString("hex"), unitPrice: a.card.unitPrice, deposit: String(deposit), calls: 0, asked: false, openTx: tx.hash, ...(work ? { work } : {}) };
    this.change((s) => s.limits.push(l));
    return l;
  }
  private payer = (l: Limit) => ({ channel: l.channel, commitKey: commitKeyFromSeed(Buffer.from(l.seed, "hex")), unitPrice: BigInt(l.unitPrice), calls: l.calls });

  /** Sends one question. It is written while you read: `read` waits for more of it, `stop` ends it. */
  async ask(id: string, question: string, maxWords?: number): Promise<string> {
    const a = pick(await this.list(), id);
    if (a.card.state !== "online") throw new Error(`${a.card.name} isn't online: ${a.card.reason ?? "try again later"}. Nothing was paid.`);
    const limit = this.openLimit(a);
    if (!limit) throw new Error(`Set a limit for ${a.card.name} first.`);
    if ([...this.running.values()].some((r) => r.limit.channel === limit.channel && !r.receipt && !r.error)) throw new Error(`${a.card.name} is still writing the last answer.`);
    return this.askOn(a, limit, question, maxWords);
  }
  /** The same on one limit, whichever it is. */
  askOn(a: OnlineAgent, limit: Limit, question: string, maxWords?: number): string {
    if (a.card.maxChars && question.length > a.card.maxChars) throw new Error(`${a.card.name} takes up to ${a.card.maxChars} characters; this is ${question.length}. Nothing was sent.`);
    const r: Running = { id: randomUUID().slice(0, 8), limit, text: "", steps: [], seconds: a.card.runs ? 0 : null, wake: [], asking: undefined as unknown as Asking };
    const change = () => r.wake.splice(0).forEach((w) => w());
    // an agent that corrects a text goes through it part by part
    const parts: { source: string; sep: string; fixed: string }[] = [];
    r.asking = ask({
      url: a.url,
      info: a.info,
      agent: a.card.id,
      text: question,
      payer: this.payer(limit),
      send: ownLine,
      bySecond: r.seconds !== null,
      onSigned: (s) => {
        limit.calls = Math.max(limit.calls, s.calls);
        this.patch(limit.channel, (l) => (l.calls = Math.max(l.calls, s.calls)));
      },
      onEvent: (e) => {
        if (e.type === "second" && r.seconds !== null) r.seconds = e.n;
        if (e.type === "tool" && e.ok !== undefined) r.steps.push(e.denied ? `${e.note}: refused, ${e.denied}` : e.note);
        if (e.type === "tree") r.tree = readTree(e.tree) ?? r.tree;
        if (e.type === "part") parts.push({ source: e.source, sep: e.sep, fixed: "" });
        if (e.type === "text") {
          if (parts.length) parts.at(-1)!.fixed += e.delta;
          r.text = parts.length ? joinParts(parts, false) : r.text + e.delta;
          if (maxWords && countWords(r.text) >= maxWords) r.asking.stop();
        }
        change();
      },
    });
    r.asking.done.then(
      (d) => {
        r.receipt = d.receipt;
        r.agreed = d.agreed;
        r.text = parts.length ? joinParts(parts, d.receipt.ending === "finished") : d.text || r.text;
        change();
      },
      (e: Error) => {
        r.error = e.message;
        change();
      },
    );
    this.running.set(r.id, r);
    limit.asked = true;
    this.patch(limit.channel, (l) => (l.asked = true));
    return r.id;
  }
  private one(id: string) {
    const r = this.running.get(id);
    if (!r) throw new Error(`There is no answer "${id}".`);
    return r;
  }
  /** Waits until the answer is over, or up to `ms`, and returns all of it so far. */
  async read(id: string, ms: number): Promise<Answer | RunResult> {
    const r = this.one(id);
    for (const end = Date.now() + ms; !r.receipt && !r.error && Date.now() < end; ) {
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([new Promise<void>((w) => r.wake.push(w)), new Promise<void>((w) => (t = setTimeout(w, end - Date.now())))]);
      clearTimeout(t);
    }
    const l = r.limit;
    if (r.seconds !== null) return this.ran(id, r, r.seconds);
    return {
      answer_id: id,
      agent: l.name,
      state: r.error ? "failed" : !r.receipt ? "writing" : r.receipt.ending === "finished" ? "finished" : "stopped",
      text: r.text,
      words: r.receipt?.words ?? countWords(r.text),
      cost_usdc: r.receipt ? usd(r.receipt.cost) : usd(BigInt(Math.floor(countWords(r.text) / 10)) * BigInt(l.unitPrice)),
      left_usdc: usd(left(l)),
      ...(r.steps.length ? { steps: r.steps } : {}),
      ...(r.tree?.hires.length ? { hired: r.tree } : {}),
      ...(r.receipt ? { model: r.receipt.model } : {}),
      ...(r.agreed ? { receipt: "signed by both sides, and public" } : {}),
      ...(r.error ? { error: r.error } : r.receipt && !["finished", "stopped"].includes(r.receipt.ending) ? { error: r.receipt.ending === "limit" ? "Your limit ran out here." : `It ended early: ${r.receipt.ending}` } : {}),
    };
  }
  private ran(id: string, r: Running, soFar: number): RunResult {
    const { receipt: got, limit: l } = r;
    const exit: Exit | undefined = got?.exit;
    const early = got && !exit ? { limit: "Stopped: your limit ran out", stopped: "Stopped by you", unpaid: "Stopped: a payment didn't arrive" }[got.ending as string] : undefined;
    return {
      answer_id: id,
      agent: l.name,
      state: r.error ? "failed" : !got ? "running" : exit && exit.code !== null ? "finished" : "stopped",
      output: r.text,
      ...(exit && exit.code !== null ? { exit_code: exit.code } : {}),
      seconds: exit?.secs ?? got?.secs ?? soFar,
      ...(exit ? { ended: exitText(exit) } : early ? { ended: early } : {}),
      cost_usdc: usd(got ? got.cost : BigInt(soFar) * BigInt(l.unitPrice)),
      left_usdc: usd(left(l)),
      ...(r.agreed ? { receipt: "signed by both sides, and public" } : {}),
      ...(r.error ? { error: r.error } : {}),
    };
  }
  async stop(id: string) {
    const r = this.one(id);
    r.asking.stop();
    return this.read(id, 20_000);
  }
  /** Ends a limit: the agent's owner is paid what was signed, and the rest goes back to the budget, in one transaction. */
  async takeBack(id: string) {
    const l = [...this.me.limits].reverse().find((x) => !x.closed && (x.agent === id || `${x.agent}@${x.owner.slice(0, 6)}` === id));
    if (!l) throw new Error(`There is no open limit for "${id}".`);
    const closed = await this.settle(l);
    return { agent: l.name, paid_usdc: usd(closed.paid), back_usdc: usd(closed.back), ...(closed.hash ? { transaction: closed.hash, link: `${TESTNET.explorer}/tx/${closed.hash}` } : {}) };
  }
  /** Pays what was signed on one limit and brings the rest back. */
  async settle(l: Limit): Promise<{ hash: string; paid: string; back: string }> {
    const ended = async () => {
      const ch = await this.c.market.channel(BigInt(l.channel));
      return ch.status === "Closed" ? { hash: "", paid: String(ch.settled), back: String(ch.refunded) } : null;
    };
    const closed = await closeChannel(l.url, commit(this.payer(l), this.c.market.id, l.calls), l.asked === false ? { commitKey: this.payer(l).commitKey, market: this.c.market.id } : undefined).catch(async (e: Error) => {
      // its owner may have closed it already
      const done = await ended().catch(() => null);
      if (!done) throw new Error(`${e.message} Its owner can settle later, and you can get the rest back without them: jari budget --revoke`);
      return done;
    });
    this.patch(l.channel, (x) => (x.closed = closed));
    return closed;
  }
}
