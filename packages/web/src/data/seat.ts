/**
 * This browser's side of Jari: its testnet wallet, the limits it has set, the seats it has taken, and what was said.
 * It all lives outside React, so an answer keeps arriving while the person looks at another page.
 */
import { useSyncExternalStore } from "react";
import { Buffer } from "buffer";
import {
  AskError, TESTNET, ask, buyUsdc, call, closeChannel, commit, commitKeyFromSeed, commitPublicKeyHex, ensureFunded, markEdits, markUnfinished, splitParts, periodAt, endOf, tokenBalance, toUnits,
  type AnswerReceipt, type Asking, type Commitment, type Mark, type Payer, type Plan, type Sub,
} from "@jari/sdk";
import { P, errText } from "./chain";
import { localKey, store } from "./local";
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
interface Saved {
  limits: Limit[];
  chats: Record<string, Turn[]>;
}
export interface Seat extends Saved {
  usdc: bigint | null;
  xlm: bigint | null;
  subs: Sub[] | null;
  plans: Record<string, Plan>;
}

const KEY = "jari.seat.v1";
function read(): Saved {
  try {
    const s = JSON.parse(store.get(KEY) ?? "null") as Saved | null;
    if (s && Array.isArray(s.limits)) {
      // a page closed in the middle of an answer: what had arrived is what there is
      for (const t of Object.values(s.chats).flat()) if (t.state !== "done" && t.state !== "failed") Object.assign(t, { state: "failed", error: { code: "closed", message: "This page was closed while it was writing." } });
      return s;
    }
  } catch {
    /* damaged: start again; the wallet has its own entry */
  }
  return { limits: [], chats: {} };
}
let state: Seat = { ...read(), usdc: null, xlm: null, subs: null, plans: {} };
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
  store.set(KEY, JSON.stringify({ limits: state.limits, chats: Object.fromEntries(Object.entries(state.chats).map(([k, t]) => [k, t.slice(-20)])) } satisfies Saved));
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
/** A funded wallet holding at least `need` USDC. Every step it takes is reported, with its transaction. */
export async function readyWallet(need: bigint, step: (s: Step) => void) {
  const me = wallet();
  const balance = () => tokenBalance(P.chain, USDC, me.publicKey()).catch(() => 0n);
  if ((await balance()) >= need) return;
  step({ id: "wallet", note: "Making your testnet wallet" });
  await ensureFunded(P.chain, me.publicKey());
  step({ id: "wallet", note: "Your testnet wallet", ok: true });
  step({ id: "usdc", note: "Getting test USDC" });
  const tx = await buyUsdc(P.chain, me, toUnits(20));
  step({ id: "usdc", note: "Test USDC", ok: true, hash: tx.hash });
  await refreshWallet();
}

// ---------------------------------------------------------------- limits (pay as you go)
export const openLimit = (s: Seat, r: AgentRow) => s.limits.find((l) => l.owner === r.owner.address && l.unitPrice === r.card.unitPrice && !l.closed && !l.closingAt);
export const spent = (l: Limit) => BigInt(l.calls) * BigInt(l.unitPrice);
export const left = (l: Limit) => BigInt(l.deposit) - spent(l);
const patchLimit = (channel: string, p: Partial<Limit>) => set({ limits: state.limits.map((l) => (l.channel === channel ? { ...l, ...p } : l)) });

export async function setLimit(r: AgentRow, usdc: string, step: (s: Step) => void): Promise<Limit> {
  const deposit = toUnits(usdc);
  await readyWallet(deposit, step);
  step({ id: "limit", note: `Setting your ${usdc} USDC limit` });
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const tx = await P.market.openChannel(wallet(), {
    payee: r.owner.address,
    token: USDC,
    deposit,
    commitKey: commitPublicKeyHex(commitKeyFromSeed(seed)),
    plan: null,
    pricePerCall: BigInt(r.card.unitPrice),
    refundWait: REFUND_WAIT,
  });
  const l: Limit = { owner: r.owner.address, url: r.owner.url, channel: String(tx.returnValue), seed: Buffer.from(seed).toString("hex"), unitPrice: r.card.unitPrice, deposit: String(deposit), calls: 0, openTx: tx.hash };
  set({ limits: [l, ...state.limits] });
  save();
  step({ id: "limit", note: `${usdc} USDC limit`, ok: true, hash: tx.hash });
  void refreshWallet();
  return l;
}
const payerOf = (l: Limit): Extract<Payer, { channel: string }> => ({ channel: l.channel, commitKey: commitKeyFromSeed(Buffer.from(l.seed, "hex")), unitPrice: BigInt(l.unitPrice), calls: l.calls });

/** Ends a limit: the owner gets what was signed, the rest comes back, in one transaction. */
export async function takeBack(channel: string) {
  const l = state.limits.find((x) => x.channel === channel);
  if (!l || l.closed) return;
  const url = state.limits.find((x) => x.owner === l.owner)?.url ?? l.url;
  try {
    const done = await closeChannel(url, commit(payerOf(l), P.market.id, l.calls));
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
  const open = state.limits.filter((l) => !l.closed);
  if (!open.length) return;
  const on = await P.market.channels(open.map((l) => BigInt(l.channel)));
  open.forEach((l, i) => {
    if (on[i].status === "Closed") patchLimit(l.channel, { closed: { hash: "", paid: String(on[i].settled), back: String(on[i].refunded) } });
    else if (on[i].status === "Closing" && !l.closingAt) patchLimit(l.channel, { closingAt: Number(on[i].closingAt) });
  });
}

// ---------------------------------------------------------------- seats (plans)
export async function refreshSubs() {
  const me = wallet().publicKey();
  const subs = (await P.market.allSubs()).filter((s) => s.subscriber === me);
  set({ subs });
}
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

export async function subscribe(r: AgentRow, plan: Plan, periods: number, step: (s: Step) => void): Promise<string> {
  const total = plan.pricePerPeriod * BigInt(periods);
  await readyWallet(total, step);
  step({ id: "seat", note: "Taking your seat" });
  const tx = await P.market.subscribe(wallet(), plan.id, periods);
  step({ id: "seat", note: "Your seat", ok: true, hash: tx.hash });
  await refreshSubs();
  void refreshWallet();
  void refreshNodes();
  return tx.hash;
}
export async function cancelSeat(sub: bigint): Promise<{ hash: string; back: bigint }> {
  const tx = await P.market.cancelSub(wallet(), sub);
  await refreshSubs();
  void refreshWallet();
  return { hash: tx.hash, back: tx.returnValue };
}

// ---------------------------------------------------------------- the conversation
const live = new Map<string, Asking>();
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
  try {
    const sub = seatWith(state, r);
    let payer: Payer;
    let limit: Limit | undefined;
    if (sub) payer = { sub: String(sub.id), key: wallet() };
    else {
      limit = openLimit(state, r);
      if (!limit || left(limit) < BigInt(limit.unitPrice)) limit = await setLimit(r, limitUsdc, step);
      payer = payerOf(limit);
    }
    const base = limit?.calls ?? 0;
    patchTurn(key, id, { state: "waiting", limit: limit?.channel });
    const asking = ask({
      url: r.owner.url,
      info: r.owner.info!,
      agent: r.card.id,
      text,
      payer,
      onSigned: (c: Commitment) => {
        patchLimit(c.channel, { calls: c.calls });
        patchTurn(key, id, { cost: String(BigInt(c.calls - base) * BigInt(r.card.unitPrice)) });
      },
      onEvent: (e) => {
        if (e.type === "start") patchTurn(key, id, { ahead: e.ahead });
        if (e.type === "tool") step({ id: e.id, note: e.note, ok: e.ok, ms: e.ms });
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
    const code = e instanceof AskError ? e.code : "failed";
    // a limit the owner's side has closed is no use any more: say so, and read the chain
    if (code === "channel_not_open" || code === "channel_closed") await refreshLimits().catch(() => {});
    patchTurn(key, id, (t) => ({ state: "failed", error: { code, message: errText(e) }, steps: t.steps.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)) }));
  } finally {
    live.delete(key);
    save();
    if (state.subs?.length) void refreshNodes();
  }
}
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
    return { marks: cut ? markUnfinished(p.source, p.fixed, t.asked) : markEdits(p.source, p.fixed, t.asked), sep: p.sep, open: last && writing };
  });
}

// ---------------------------------------------------------------- the owner's own computer
export const getModel = (url: string) => call(`${url}/model`, {}).then(() => refreshNodes());
