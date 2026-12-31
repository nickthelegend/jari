/**
 * This browser's side of Jari: its testnet wallet, the limits it has set, the seats it has taken, and what was said.
 * History lives outside React. A pending payment belongs to the visible page that started it.
 */
import { useSyncExternalStore } from "react";
import { Buffer } from "buffer";
import {
  clients, type Jari, AskError, JariError, TESTNET, ask, buyUsdc, call, closeChannel, commit, commitKeyFromSeed, commitPublicKeyHex, ensureFunded, markEdits, markUnfinished, splitParts, wholeSentences, periodAt, endOf, seated, hourPlan, nodeInfo, tokenBalance, toUnits, spendable, topUp,
  type AnswerReceipt, type Asking, type Commitment, type Mark, type Payer, type Plan, type Split, type Sub,
} from "@jari/sdk";
import { P, errText } from "./chain";
import { PaymentPage, pageOf } from "./paymentPage";
import { journal, pendingKey, type PurchaseKind } from "./pending";
import { buy } from "./purchase";
import { localKey, store } from "./local";
import { D } from "./recorded";
import { usd } from "./format";
import { refreshNodes, type AgentRow } from "./nodes";

const USDC = TESTNET.usdc.sac;
export const LIMITS = ["0.05", "0.10", "0.50"] as const;
/** After this long without a word from the owner's computer, the person can take the rest back alone. */
export const REFUND_WAIT = 3600n;

// ---------------------------------------------------------------- what is remembered
export interface Limit {
  owner: string;
  url: string;
  channel: string;
  seed: string;
  unitPrice: string;
  deposit: string;
  /** Ten-word units signed for. */
  calls: number;
  /** Whether anything was ever asked on it. */
  asked?: boolean;
  /** The agent's plan it names on chain. */
  plan?: string;
  openTx: string;
  closed?: { hash: string; paid: string; back: string };
  /** The person asked the contract itself; it pays out at this second. */
  closingAt?: number;
}
export interface Part {
  source: string;
  sep: string;
  fixed: string;
}
export interface Step {
  id: string;
  note: string;
  ok?: boolean;
  ms?: number;
  hash?: string;
}
export interface Turn {
  id: string;
  asked: string;
  at: number;
  state: "preparing" | "waiting" | "writing" | "stopping" | "done" | "failed";
  steps: Step[];
  text: string;
  /** Set for an agent that marks changes in the person's own text. */
  parts?: Part[];
  total?: number;
  ahead?: number;
  /** Marks the person decided on: "part:mark" -> use it or not. */
  decided?: Record<string, boolean>;
  receipt?: AnswerReceipt;
  /** Money paid so far for this answer, in contract units. */
  cost: string;
  error?: { code: string; message: string };
  limit?: string;
}
/** A limit that was sent to be set, and whose number this page doesn't know yet. */
type Opening = Pick<Limit, "owner" | "url" | "seed" | "unitPrice" | "deposit"> & { at: number };
interface Saved {
  limits: Limit[];
  opening: Opening[];
  chats: Record<string, Turn[]>;
}
export interface Seat extends Saved {
  usdc: bigint | null;
  xlm: bigint | null;
  /** The subscriptions this wallet has, and those it shares. */
  subs: Sub[] | null;
  /** Everybody's: they say when a seat is free again. */
  all: Sub[] | null;
  /** The shared ones: this wallet is a member, the split contract is the subscriber. */
  splits: Split[];
  plans: Record<string, Plan>;
}

const KEY = "jari.seat.v1";
function read(): Saved {
  try {
    const s = JSON.parse(store.get(KEY) ?? "null") as Saved | null;
    if (s && Array.isArray(s.limits)) {
      // a page closed in the middle of an answer: what had arrived is what there is
      for (const t of Object.values(s.chats).flat()) if (t.state !== "done" && t.state !== "failed") Object.assign(t, { state: "failed", error: { code: "closed", message: "This page was closed while it was writing." } });
      return { ...s, opening: s.opening ?? [] };
    }
  } catch {
    /* damaged: start again; the wallet has its own entry */
  }
  return { limits: [], opening: [], chats: {} };
}
let state: Seat = { ...read(), usdc: null, xlm: null, subs: null, all: null, splits: [], plans: {} };
const watchers = new Set<() => void>();
let saving: ReturnType<typeof setTimeout> | null = null;
function set(p: Partial<Seat>) {
  state = { ...state, ...p };
  watchers.forEach((w) => w());
  saving ??= setTimeout(save, 250);
}
function save() {
  if (saving) clearTimeout(saving);
  saving = null;
  store.set(KEY, JSON.stringify({ limits: state.limits, opening: state.opening, chats: Object.fromEntries(Object.entries(state.chats).map(([k, t]) => [k, t.slice(-20)])) } satisfies Saved));
}
if (typeof window !== "undefined") window.addEventListener("pagehide", save);
export const useSeat = () =>
  useSyncExternalStore(
    (w) => (watchers.add(w), () => watchers.delete(w)),
    () => state,
  );
export const chatKey = (r: AgentRow) => `${r.owner.address}/${r.card.id}`;

// ---------------------------------------------------------------- the wallet
export const wallet = () => localKey("wallet");
export async function refreshWallet() {
  const me = wallet().publicKey();
  const [usdc, xlm] = await Promise.all([tokenBalance(P.chain, USDC, me).catch(() => null), tokenBalance(P.chain, TESTNET.xlm, me).catch(() => null)]);
  set({ usdc, xlm });
}
/** XLM a wallet sells for its first test USDC, and what it has to have for that: the trustline takes half an XLM. */
const SELL = toUnits(20);
export const TO_BUY = toUnits(21);
/** A funded wallet holding at least `need` USDC. Every step it takes is reported, with its transaction. */
export async function readyWallet(need: bigint, step: (s: Step) => void) {
  const me = wallet();
  const balance = () => tokenBalance(P.chain, USDC, me.publicKey()).catch((e) => {
    if (/fetch|network|timeout|timed out|load failed/i.test(errText(e)) || /connection dropped/i.test(errText(e))) throw e;
    return 0n;
  });
  if ((await balance()) >= need) return;
  step({ id: "wallet", note: "Making your wallet" });
  await ensureFunded(P.chain, me.publicKey());
  step({ id: "wallet", note: "Your testnet wallet", ok: true });
  step({ id: "usdc", note: "Getting test USDC" });
  const tx = await paying(step, async (P) => {
    const short = TO_BUY - (await spendable(P.chain.server, me.publicKey()));
    if (short > 0n) await topUp(P.chain.server, me.publicKey(), short, { onEach: P.chain.onTopUp, horizon: P.chain.net.horizonUrl });
    return buyUsdc(P.chain, me, SELL);
  });
  step({ id: "usdc", note: "Test USDC", ok: true, hash: tx.hash });
  await refreshWallet();
}

/** A step that Stellar charges for. If the wallet can't pay for it, it gets more test XLM first, and the list of steps says so. */
export async function paying<T>(step: (s: Step) => void, job: (client: Jari) => Promise<T>, kind?: PurchaseKind): Promise<T> {
  const page = pageOf(step);
  page?.check();
  const attempt = page && kind ? journal(pendingKey(wallet().publicKey(), location.pathname), kind, page.signal) : null;
  const client = page ? clients(P.deployment, P.chain.guarded((hashes, until) => {
    page.check();
    attempt?.beforeSend(hashes, until);
    if (attempt) page.release = attempt.release;
    page.check(hashes);
  })) : P;
  let more = false;
  const mine = (client.chain.onTopUp = () => {
    more = true;
    step({ id: "xlm", note: "Getting more test XLM" });
  });
  try {
    const got = await job(client).catch((e) => {
      if (e instanceof JariError && !e.detail.unsure) attempt?.release(true);
      throw e;
    });
    if (page) page.hashes.clear();
    try {
      if (more) step({ id: "xlm", note: "More test XLM", ok: true });
    } catch {
      /* a dropped try. What it paid still counts */
    }
    return got;
  } finally {
    if (client.chain.onTopUp === mine) client.chain.onTopUp = undefined;
  }
}
/** Storing it costs more than testnet's faucet gives anyone. Nothing was sent, and trying again won't help for now. */
export const tooDear = (e: unknown) => e instanceof JariError && e.detail.stage === "fee";
/** Someone with USDC, for asking the network what a step costs before the person has a wallet. Nothing is signed or sent. */
export const ASKING = D.accounts.owner as string;
export const seatOp = (plan: bigint, periods: number, cover: { owner: string; n: number } | null = null) => (cover ? P.bond!.rentOp(ASKING, { ...cover, plan, periods }) : P.market.op("subscribe", P.market.subscribeArgs(ASKING, plan, periods)));
export const limitOp = (r: AgentRow, usdc: string) => P.market.op("open_channel", P.market.openChannelArgs({ payer: ASKING, ...limitTerms(r, toUnits(usdc), "11".repeat(32)) }));

// ---------------------------------------------------------------- limits (pay as you go)
export const openLimit = (s: Seat, r: AgentRow) => s.limits.find((l) => l.owner === r.owner.address && l.unitPrice === r.card.unitPrice && !l.closed && !l.closingAt && (l.plan === undefined || r.card.plans.some((p) => p.id === l.plan)));
export const spent = (l: Limit) => BigInt(l.calls) * BigInt(l.unitPrice);
export const left = (l: Limit) => BigInt(l.deposit) - spent(l);
const patchLimit = (channel: string, p: Partial<Limit>) => set({ limits: state.limits.map((l) => (l.channel === channel ? { ...l, ...p } : l)) });

/** The last look before money moves: an agent that has gone away, or used up its owner's limit for the day, isn't paid. */
export async function stillOnline(r: AgentRow) {
  const now = await nodeInfo(r.owner.url, 8000).catch(() => null);
  if (navigator.onLine === false) throw new Error("You're offline. Nothing was paid.");
  const card = now?.owner === r.owner.address ? now.agents.find((a) => a.id === r.card.id) : undefined;
  if (card?.state === "online") return card;
  void refreshNodes();
  throw new Error(`${card?.reason ?? "Its computer is off"}. Nothing was paid.`);
}
const limitTerms = (r: AgentRow, deposit: bigint, commitKey: string) => ({
  payee: r.owner.address,
  token: USDC,
  deposit,
  commitKey,
  // the agent's hourly plan: it says on chain which agent this limit is for
  plan: hourPlan(r.card),
  pricePerCall: BigInt(r.card.unitPrice),
  refundWait: REFUND_WAIT,
});
export function setLimit(r: AgentRow, usdc: string, step: (s: Step) => void): Promise<Limit> {
  const deposit = toUnits(usdc);
  return buy<Uint8Array, Limit>(`limit/${chatKey(r)}/${usdc}`, {
    terms: () => crypto.getRandomValues(new Uint8Array(32)),
    ready: async () => {
      if (state.opening.length) {
        await refreshLimits();
        const l = openLimit(state, r);
        if (l && left(l) >= deposit) return l;
      }
      await readyWallet(deposit, step);
      await stillOnline(r);
    },
    pay: async (key) => {
      step({ id: "limit", note: `Setting your ${usdc} USDC limit` });
      const seed = Buffer.from(key).toString("hex");
      const opening: Opening = { owner: r.owner.address, url: r.owner.url, seed, unitPrice: r.card.unitPrice, deposit: String(deposit), at: Date.now(), ...(hourPlan(r.card) === null ? {} : { plan: String(hourPlan(r.card)) }) };
      // only this key can use or close the limit, so it is saved before the money goes
      set({ opening: [opening, ...state.opening.filter((o) => o.seed !== seed)] });
      save();
      const tx = await paying(step, (P) => P.market.openChannel(wallet(), limitTerms(r, deposit, commitPublicKeyHex(commitKeyFromSeed(key)))), "limit");
      return opened(opening, String(tx.returnValue), tx.hash);
    },
    show: (l) => {
      step({ id: "limit", note: `${usdc} USDC limit`, ok: true, ...(l.openTx && { hash: l.openTx }) });
      pageOf(step)?.shown();
      void refreshWallet();
    },
  });
}
/** A limit that was being set is there: from now on it is one of this browser's limits. */
function opened({ at: _, ...o }: Opening, channel: string, openTx: string): Limit {
  // the chain may have told this page before the transaction's own answer came
  const had = state.limits.find((x) => x.channel === channel);
  const l: Limit = { ...o, channel, calls: 0, asked: false, ...had, openTx: openTx || had?.openTx || "" };
  set({ limits: [l, ...state.limits.filter((x) => x !== had)], opening: state.opening.filter((x) => x.seed !== o.seed) });
  save();
  return l;
}
const payerOf = (l: Limit): Extract<Payer, { channel: string }> => ({ channel: l.channel, commitKey: commitKeyFromSeed(Buffer.from(l.seed, "hex")), unitPrice: BigInt(l.unitPrice), calls: l.calls });

/** Ends a limit: the owner gets what was signed, the rest comes back, in one transaction. */
export async function takeBack(channel: string) {
  const l = state.limits.find((x) => x.channel === channel);
  if (!l || l.closed) return;
  const url = state.limits.find((x) => x.owner === l.owner)?.url ?? l.url;
  try {
    const done = await closeChannel(url, commit(payerOf(l), P.market.id, l.calls), l.asked === false ? { commitKey: payerOf(l).commitKey, market: P.market.id } : undefined);
    patchLimit(channel, { closed: done });
  } catch (e) {
    // the chain is the truth: the owner's computer may already have closed it
    const ch = await P.market.channel(BigInt(channel));
    if (ch.status !== "Closed") throw e;
    patchLimit(channel, { closed: { hash: "", paid: String(ch.settled), back: String(ch.refunded) } });
  }
  save();
  void refreshWallet();
}
/** The owner's computer is gone: the contract gives them an hour to show a signature, then pays the rest back. */
export async function takeBackAlone(channel: string) {
  const l = state.limits.find((x) => x.channel === channel)!;
  if (!l.closingAt) {
    const tx = await P.market.closeStart(wallet(), BigInt(channel));
    patchLimit(channel, { closingAt: Number(tx.returnValue) });
  } else {
    const tx = await P.market.finalize(wallet(), BigInt(channel));
    const ch = await P.market.channel(BigInt(channel));
    patchLimit(channel, { closed: { hash: tx.hash, paid: String(ch.settled), back: String(ch.refunded) } });
  }
  save();
  void refreshWallet();
}
/** Limits this browser thinks are open, checked against the chain. */
export async function refreshLimits() {
  if (state.opening.length) {
    // this page was closed, or lost its line, while a limit was being set: its key says which one on the chain it is
    const all = await P.market.channels(Array.from({ length: Number(await P.market.channelCount()) }, (_, i) => i));
    for (const o of state.opening) {
      const key = commitPublicKeyHex(commitKeyFromSeed(Buffer.from(o.seed, "hex")));
      const c = all.find((x) => x.commitKey === key);
      if (c) opened(o, String(c.id), "");
      // a transaction is good for two minutes. After ten it can't arrive any more
      else if (Date.now() - o.at > 600_000) set({ opening: state.opening.filter((x) => x !== o) });
    }
  }
  const open = state.limits.filter((l) => !l.closed);
  if (!open.length) return;
  const on = await P.market.channels(open.map((l) => BigInt(l.channel)));
  open.forEach((l, i) => {
    if (on[i].status === "Closed") patchLimit(l.channel, { closed: { hash: "", paid: String(on[i].settled), back: String(on[i].refunded) } });
    else if (on[i].status === "Closing" && !l.closingAt) patchLimit(l.channel, { closingAt: Number(on[i].closingAt) });
    if (l.plan === undefined && on[i].plan !== null) patchLimit(l.channel, { plan: String(on[i].plan) });
  });
}

// ---------------------------------------------------------------- seats (plans)
let subsRead = 0;
let subsApplied = 0;
export async function refreshSubs() {
  const read = ++subsRead;
  const me = wallet().publicKey();
  const [all, splits] = await Promise.all([P.market.allSubs(), P.split ? P.split.mine(me) : []]);
  const subs = all.filter((s) => s.subscriber === me || splits.some((x) => x.sub === s.id && x.state === "running"));
  // An earlier read can finish after a confirmed payment has become visible.
  if (read > subsApplied) {
    subsApplied = read;
    set({ all, splits, subs });
  }
  return state.subs ?? subs;
}
/** The split behind a subscription, when this wallet only has a part of it. */
export const sharedBy = (s: Seat, sub: Sub): Split | null => s.splits.find((x) => x.sub === sub.id) ?? null;
export async function loadPlans(ids: string[]) {
  const need = ids.filter((i) => !state.plans[i]);
  if (!need.length) return;
  const got = await P.market.plans(need.map((i) => BigInt(i)));
  set({ plans: { ...state.plans, ...Object.fromEntries(got.map((p) => [String(p.id), p])) } });
}
export const nowSecs = () => Math.floor(Date.now() / 1000);
/** Your running subscription to this agent, newest first. */
export const seatWith = (s: Seat, r: AgentRow, now = nowSecs()): Sub | null =>
  [...(s.subs ?? [])].reverse().find((x) => x.provider === r.owner.address && r.card.plans.some((p) => p.id === String(x.plan)) && periodAt(x, now) !== null) ?? null;
export const seatEnds = endOf;
/** When the next seat is free, for an agent that has none left: the owner's server counts the same way. */
export function nextSeat(s: Pick<Seat, "all">, r: AgentRow, now = nowSecs()): number | null {
  const { total } = r.card.seats;
  const ends = seated((s.all ?? []).filter((x) => x.provider === r.owner.address && r.card.plans.some((p) => p.id === String(x.plan))), total).map(endOf).filter((e) => e > now);
  return ends.length >= total ? Math.min(...ends) : null;
}

/** When this visitor last paid for a seat, so that what they paid for can be shown to them. */
export let paidAt = 0;
export const hasPaid = () => void (paidAt = Date.now());
/** `cover`: the agent in the bond contract, when a missed call pays this rental back. The contract refuses it if that isn't so any more, and then nothing is paid. */
export async function subscribe(r: AgentRow, plan: Plan, periods: number, step: (s: Step) => void, cover: { owner: string; n: number } | null = null): Promise<string> {
  const trades = Boolean(r.card.trades);
  const { hash } = await buy(`seat/${plan.id}/${periods}`, {
    terms: () => cover,
    ready: async () => {
      await readyWallet(plan.pricePerPeriod * BigInt(periods), step);
      await stillOnline(r);
      // counted on the chain: the server's number can be some minutes old, or missing
      const all = await P.market.allSubs();
      set({ all });
      // it is theirs already: an earlier press went through, and this page hadn't heard
      if (seatWith({ ...state, subs: all.filter((s) => s.subscriber === wallet().publicKey()) }, r)) return { hash: "" };
      if (nextSeat(state, r) !== null) throw new Error("Someone just took the last seat. Nothing was paid.");
    },
    pay: async (cover) => {
      step({ id: "seat", note: trades ? "Renting it" : "Taking your seat" });
      return paying(step, (P) => (cover ? P.bond!.rent(wallet(), { ...cover, plan: plan.id, periods }) : P.market.subscribe(wallet(), plan.id, periods)), "seat").catch((e) => {
        throw e instanceof JariError && e.detail.name === "NoCover" ? new Error("Someone was faster, and its stake covers no more rentals now. Nothing was paid.") : e;
      });
    },
    show: (tx: { hash: string }) => step({ id: "seat", note: trades ? "You rent it" : "Your seat", ok: true, ...(tx.hash && { hash: tx.hash }) }),
  });
  hasPaid();
  // it is paid: a server that is silent now mustn't make this look like a payment that failed
  await refreshSubs().then(() => pageOf(step)?.shown(), () => {});
  void refreshWallet();
  void refreshNodes();
  return hash;
}
export async function cancelSeat(sub: bigint, step: (s: Step) => void): Promise<{ hash: string; back: bigint }> {
  const tx = await buy(`seat/cancel/${sub}`, {
    pay: async () => {
      step({ id: "cancel", note: "Cancelling" });
      return paying(step, (P) => P.market.cancelSub(wallet(), sub));
    },
    show: ({ hash }) => step({ id: "cancel", note: "Cancelled", ok: true, hash }),
  });
  await refreshSubs().catch(() => {});
  void refreshWallet();
  return { hash: tx.hash, back: tx.returnValue };
}

// ---------------------------------------------------------------- the conversation
const live = new Map<string, Asking>();
const conversations = new Map<string, PaymentPage>();
export function leaveChat(key: string) { conversations.get(key)?.stop(); }
const patchTurn = (key: string, id: string, p: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
  set({ chats: { ...state.chats, [key]: (state.chats[key] ?? []).map((t) => (t.id === id ? { ...t, ...(typeof p === "function" ? p(t) : p) } : t)) } });
export const isBusy = (turns: Turn[] | undefined) => !!turns?.some((t) => t.state !== "done" && t.state !== "failed");

/** Asks. With a seat it is signed by the wallet; otherwise it is paid by the word from a limit, made here if there is none. */
export async function askAgent(r: AgentRow, text: string, limitUsdc: string) {
  const key = chatKey(r);
  if (isBusy(state.chats[key])) return;
  const id = `${Date.now()}`;
  text = text.trim();
  const turn: Turn = { id, asked: text, at: Date.now(), state: "preparing", steps: [], text: "", cost: "0", ...(r.card.edits ? { parts: [] } : {}) };
  set({ chats: { ...state.chats, [key]: [...(state.chats[key] ?? []), turn] } });
  const step = (s: Step) => patchTurn(key, id, (t) => ({ steps: t.steps.some((x) => x.id === s.id) ? t.steps.map((x) => (x.id === s.id ? s : x)) : [...t.steps, s] }));
  const page = new PaymentPage(step, (message) => {
    patchTurn(key, id, (t) => ({
      state: "failed",
      error: { code: "interrupted", message },
      steps: t.steps.filter((s) => s.ok !== undefined),
    }));
    if (page.hashes.size) void refreshLimits().catch(() => {});
  });
  conversations.set(key, page);
  try {
    page.check();
    const sub = seatWith(state, r);
    let payer: Payer;
    let limit: Limit | undefined;
    if (sub) payer = { sub: String(sub.id), key: wallet() };
    else {
      limit = openLimit(state, r);
      if (!limit || left(limit) < BigInt(limit.unitPrice)) limit = await setLimit(r, limitUsdc, step);
      payer = payerOf(limit);
    }
    page.check();
    const base = limit?.calls ?? 0;
    if (limit) patchLimit(limit.channel, { asked: true });
    patchTurn(key, id, { state: "waiting", limit: limit?.channel });
    const asking = ask({
      url: r.owner.url,
      info: r.owner.info!,
      agent: r.card.id,
      text,
      payer,
      bySecond: Boolean(r.card.runs),
      signal: page.signal,
      onSigned: (c: Commitment) => {
        page.committed = true;
        patchLimit(c.channel, { calls: c.calls });
        patchTurn(key, id, { cost: String(BigInt(c.calls - base) * BigInt(r.card.unitPrice)) });
      },
      onEvent: (e) => {
        if (e.type === "start") patchTurn(key, id, { ahead: e.ahead });
        if (e.type === "tool") step({ id: e.id, note: e.denied ? `${e.note}: ${e.denied.replace(/^.*?: (?=[A-Z][^:]*$)/, "")}` : e.note, ok: e.ok, ms: e.ms });
        if (e.type === "second") patchTurn(key, id, (t) => ({ state: t.state === "stopping" ? "stopping" : "writing" }));
        if (e.type === "part") patchTurn(key, id, (t) => ({ state: "writing", total: e.total, parts: [...(t.parts ?? []), { source: e.source, sep: e.sep, fixed: "" }] }));
        if (e.type === "text")
          patchTurn(key, id, (t) => ({
            state: t.state === "stopping" ? "stopping" : "writing",
            text: t.text + e.delta,
            ...(t.parts?.length ? { parts: t.parts.map((p, i) => (i === t.parts!.length - 1 ? { ...p, fixed: p.fixed + e.delta } : p)) } : {}),
          }));
      },
    });
    live.set(key, asking);
    const { receipt } = await asking.done;
    patchTurn(key, id, { state: "done", receipt, cost: receipt.cost });
  } catch (e) {
    if (page.signal.aborted) return;
    const code = !navigator.onLine ? "interrupted" : e instanceof AskError ? e.code : tooDear(e) ? "dear" : "failed";
    // a limit the owner's side has closed is no use any more: say so, and read the chain
    if (code === "channel_not_open" || code === "channel_closed") await refreshLimits().catch(() => {});
    patchTurn(key, id, (t) => ({ state: "failed", error: { code, message: errText(e) }, steps: t.steps.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)) }));
  } finally {
    page.dispose();
    if (conversations.get(key) === page) conversations.delete(key);
    if (live.get(key) && !conversations.has(key)) live.delete(key);
    save();
    if (state.subs?.length) void refreshNodes();
  }
}
/** One part of a piece of work for several: a question on a limit of its own. It isn't kept as a chat; whoever asks keeps the answer. */
export async function askOn(r: AgentRow, l: Limit, text: string, onText: (text: string) => void, signal?: AbortSignal): Promise<{ text: string; receipt: AnswerReceipt }> {
  let got = "";
  let sep = "";
  patchLimit(l.channel, { asked: true });
  const { receipt } = await ask({
    url: r.owner.url,
    info: r.owner.info!,
    agent: r.card.id,
    text,
    payer: payerOf(l),
    signal,
    onSigned: (c: Commitment) => patchLimit(c.channel, { calls: c.calls }),
    onEvent: (e) => {
      if (e.type === "part") [got, sep] = [got + sep, e.sep];
      if (e.type === "text") onText((got += e.delta));
    },
  }).done.finally(save);
  return { text: got, receipt };
}
export const limitOf = (channel: string) => state.limits.find((l) => l.channel === channel);
export function stopAnswer(key: string) {
  const t = state.chats[key]?.at(-1);
  if (!t || !live.has(key)) return;
  patchTurn(key, t.id, { state: "stopping" });
  live.get(key)!.stop();
}
export const decide = (key: string, turn: string, mark: string, use: boolean) => patchTurn(key, turn, (t) => ({ decided: { ...t.decided, [mark]: use } }));
export const clearChat = (key: string) => set({ chats: { ...state.chats, [key]: [] } });

/** The person's text with every change marked, part by part. What the agent never reached is there, untouched. */
export function marksOf(t: Turn): { marks: Mark[]; sep: string; open: boolean }[] {
  const got = t.parts ?? [];
  const writing = t.state !== "done" && t.state !== "failed";
  return splitParts(t.asked.trim()).map((whole, i) => {
    const p = got[i];
    if (!p?.fixed) return { marks: [{ kind: "same", text: whole.text }], sep: whole.sep, open: writing };
    const last = i === got.length - 1;
    const cut = last && (writing || t.receipt?.ending !== "finished");
    return { marks: cut ? markUnfinished(p.source, last && writing ? wholeSentences(p.fixed) : p.fixed, t.asked) : markEdits(p.source, p.fixed, t.asked), sep: p.sep, open: last && writing };
  });
}

// ---------------------------------------------------------------- the owner's own computer
export const getModel = (url: string) => call(`${url}/model`, {}).then(() => refreshNodes());

/** Signatures cover a cumulative channel balance. Don't report that entire
 * balance as the charge for an interrupted answer. */
export function interruptedCost(t: Pick<Turn, "cost" | "limit">, l?: Limit) {
  if (!l) return t.limit ? "Check your limit in Wallet." : "Answer interrupted. No new charge signed.";
  const signed = `${usd(t.cost, 7)} USDC signed for this answer.`;
  return signed + (l.closed ? ` Limit paid ${usd(l.closed.paid, 7)} USDC. Refunded ${usd(l.closed.back, 7)} USDC.` : " Limit still open.");
}

export function reconcileChats() {
  for (const [key, turns] of Object.entries(state.chats)) {
    for (const t of turns) {
      if (t.error?.code !== "interrupted" && t.error?.code !== "closed" && !t.error?.message.startsWith("You're offline.")) continue;
      const l = t.limit ? limitOf(t.limit) : undefined;
      patchTurn(key, t.id, { error: { code: "checked", message: interruptedCost(t, l) } });
    }
  }
}
