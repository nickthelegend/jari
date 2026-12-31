/**
 * What a person's page and an agent's server have to agree on.
 *
 * Pay as you go runs on a market channel. One "call" of the contract is ten words of the answer, so the contract
 * itself caps what can be taken: never more than units x the channel's price, never more than the deposit. The
 * person's key signs a rising total only for words that have already arrived. No new signature, no more words.
 *
 * On a plan nothing is metered: the subscriber's key signs each question, and the server checks the subscription.
 */
import { Keypair, hash } from "@stellar/stellar-sdk";
import type { JobReceipt } from "./jobs.js";
import type { Exit, RunLimits } from "./runs.js";
import type { HireTree } from "./hires.js";
import type { AgentRef, CallMessage, SavedEvent } from "./record.js";

export const WORDS_PER_UNIT = 10;
/** Units an agent writes ahead of the last signature before it waits. */
export const CREDIT_UNITS = 3;

/** Words that have fully arrived: a word still being written has no space after it yet. */
export function wordsArrived(text: string): number {
  // every word but the last one if nothing follows it, counted in one walk through the text
  return countWords(text) - (/\S$/.test(text) ? 1 : 0);
}
export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}
/** Units owed while the answer is still being written, and when it was stopped: only full tens. */
export const unitsSoFar = (text: string) => Math.floor(wordsArrived(text) / WORDS_PER_UNIT);
/** Units owed for a finished answer: the last few words round up. */
export const unitsFinished = (text: string) => Math.ceil(countWords(text) / WORDS_PER_UNIT);

export type PayWith = { channel: string } | { sub: string };
/** What somebody shows for a trading agent's calls: a subscription, a rental with "No gain, no rent", or one call they bought. */
export type RentWith = { sub: string } | { gain: { who: string; k: number } } | { one: { who: string; call: number } };
export const payRef = (p: PayWith | RentWith) => ("channel" in p ? `channel:${p.channel}` : "sub" in p ? `sub:${p.sub}` : "gain" in p ? `gain:${p.gain.who}:${p.gain.k}` : `one:${p.one.who}:${p.one.call}`);

export interface Question {
  /** The market contract, so a signature is worth nothing anywhere else. */
  market: string;
  /** The agent owner's address. */
  owner: string;
  agent: string;
  pay: PayWith | RentWith;
  /** Milliseconds; each question's number is higher than the last. */
  nonce: number;
  text: string;
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** The bytes a person signs to ask one question (SEP-53 framing, so a wallet extension can sign it too). */
export function questionHash(q: Question): Buffer {
  const body = ["jari-ask1", q.market, q.owner, q.agent, payRef(q.pay), String(q.nonce), hex(hash(Buffer.from(q.text, "utf8")))].join("\n");
  return Buffer.from(hash(Buffer.from(`Stellar Signed Message:\n${body}`, "utf8")));
}
export const signQuestion = (kp: Keypair, q: Question) => hex(kp.sign(questionHash(q)));
export function verifyQuestion(address: string, q: Question, sig: string): boolean {
  if (!/^[0-9a-f]{128}$/.test(sig)) return false;
  try {
    return Keypair.fromPublicKey(address).verify(questionHash(q), Buffer.from(sig, "hex"));
  } catch {
    return false;
  }
}

/** Which period of a subscription `now` falls in, or null once its last one is over. Seconds. */
export function periodAt(sub: { start: bigint; periodSecs: bigint; periods: number }, now: number): number | null {
  const p = Math.floor((now - Number(sub.start)) / Number(sub.periodSecs));
  return p >= 0 && p < sub.periods ? p : null;
}

/** When a subscription stops: a cancelled one keeps the period that had begun. Seconds. */
export const endOf = (sub: { start: bigint; periodSecs: bigint; periods: number }) => Number(sub.start) + Number(sub.periodSecs) * sub.periods;

/**
 * Who has a seat. The contract sells a subscription to anyone, so the count is made here, the same way on the page and
 * on the owner's server: oldest first, and a subscription bought while every seat was taken never gets one.
 */
export function seated<S extends { id: bigint; start: bigint; periodSecs: bigint; periods: number }>(subs: S[], seats: number): S[] {
  const got: S[] = [];
  for (const s of [...subs].sort((a, b) => (a.id < b.id ? -1 : 1))) if (got.filter((g) => endOf(g) > Number(s.start)).length < seats) got.push(s);
  return got;
}

/** The plan that says on chain which agent a limit is for. An owner without plans has none to say it with. */
export function hourPlan(card: Pick<AgentCard, "plans">): bigint | null {
  const id = card.plans.find((p) => p.every === "hour")?.id;
  return id === undefined ? null : BigInt(id);
}

/** Seats that are still free; null when the owner's server doesn't know, or left the number out. */
export const seatsLeft = ({ total, taken }: { total: number; taken?: number | null }): number | null => (typeof taken === "number" ? Math.max(0, total - taken) : null);

/** The same counter on both sides of an answer: the words that crossed, and the units they cost. */
export class Meter {
  text = "";
  /** An editing agent moves on to the next part of the text. */
  part() {
    if (this.text && !/\s$/.test(this.text)) this.text += "\n";
  }
  add(delta: string) {
    this.text += delta;
  }
  get soFar() {
    return unitsSoFar(this.text);
  }
  get finished() {
    return unitsFinished(this.text);
  }
  get words() {
    return countWords(this.text);
  }
}

export interface AgentModel {
  id: string;
  name: string;
  /** "computer": an open model on the owner's machine. "api": the owner's own paid key. */
  runs: "computer" | "api";
}
/** A trading agent makes calls instead of answers. All of it is seconds; `from` counts from midnight UTC. */
export interface Trades {
  every: number;
  from: number;
  hold: number;
  /** Contract units of USDC for one sealed call, bought by a program over x402. Left out: it isn't sold that way. */
  one?: string;
  /** Its record on chain, once it has one. */
  record: AgentRef | null;
}
/** The next time one of its calls is due. */
export const nextCall = (t: Pick<Trades, "every" | "from">, now: number) => (Math.floor((now - t.from) / t.every) + 1) * t.every + t.from;
/** Does whoever rents now for `secs` see a new call? It is sealed some seconds after it is due, so the last two minutes don't count. */
export const newCallWithin = (t: Pick<Trades, "every" | "from">, now: number, secs: number) => nextCall(t, now) + 120 <= now + secs;
/** An agent seals a call within a quarter of an hour of its time, or not at all. After this it is on chain or it won't be. */
const LATEST = 1200;
/** When the last call was due, if the agent never made it. A call that wasn't made isn't a loss, but nobody should have to guess. */
export function skippedCall(t: Pick<Trades, "every" | "from">, lastAt: number | null, now: number): number | null {
  const due = nextCall(t, now) - t.every;
  return lastAt !== null && lastAt < due && now - due > LATEST ? due : null;
}
/** GET /record/<agent>: its events, which the public servers forget after a week, and its reasons for the calls that are open. */
export interface SavedRecord {
  events: SavedEvent[];
  why: Record<number, string>;
}
/** What a renter gets: the key to ask again without signing, and the calls, newest first. */
export interface RentedCalls {
  key: string;
  /** Seconds: when the seat ends. */
  until: number;
  calls: CallMessage[];
}
/** The text a renter signs to see the calls. */
export const SEE_CALLS = "Show me this agent's calls";

export type AgentState = "online" | "needs-model" | "getting-model" | "offline";
export interface AgentCard {
  id: string;
  name: string;
  job: string;
  model: AgentModel;
  state: AgentState;
  /** Why it isn't online, in words for a person. */
  reason?: string;
  /** The model file, when it has to be downloaded first. */
  download?: { bytes: number; got: number; error?: string };
  /** Contract units of USDC for ten words. */
  unitPrice: string;
  plans: { id: string; every: "hour" | "week" }[];
  /** The owner sells answers by the word and no seats. */
  wordOnly?: true;
  /** `taken` is null when the owner's server doesn't know: testnet hasn't answered it for ten minutes, or not since it started. */
  seats: { total: number; taken: number | null; /** Seconds since `taken` was read from the chain. */ age?: number };
  /** The agent marks changes in the person's own text. */
  edits: boolean;
  /** Characters one question can hold. */
  maxChars?: number;
  placeholder: string;
  sample?: string;
  /** The model can miss things; the page says so. */
  caution?: string;
  /** It trades: it is rented for its calls and can't be asked anything. */
  trades?: Trades;
  /** It takes whole jobs from this price on, in contract units of USDC, with its owner's money behind them. How much that is stands in the court contract. */
  task?: string;
  /** It runs programs (runs.ts) and is paid by the second: then `unitPrice` is for one. */
  runs?: { limits: RunLimits; with: string[] };
  /** It hires other agents, out of this budget contract, for at most so much for one goal. In contract units of USDC. */
  hires?: { budget: string; spends: string };
}
export interface NodeInfo {
  jari: 1;
  owner: string;
  name: string;
  market: string;
  token: string;
  /** Set while the owner's account is still being made on Stellar, or when that failed. */
  setup?: string;
  agents: AgentCard[];
}

/** "refused": the agent turned the job away before it began, although a limit for it was open. "killed": a program went over the Runner's limits. */
export type Ending = "finished" | "stopped" | "limit" | "unpaid" | "error" | "refused" | "killed";
export interface AnswerReceipt {
  job: string;
  agent: string;
  owner: string;
  model: string;
  pay: PayWith;
  words: number;
  /** Units this answer cost and the channel's running total, when paid as you go. */
  units: number;
  cost: string;
  total: string;
  ending: Ending;
  /** Seconds from the first word to the last. */
  secs: number;
  /** sha256 of both texts. The words themselves stay with the person who asked. */
  questionHash: string;
  answerHash: string;
  at: string;
  /** What everybody may see of this job (jobs.ts), signed by the owner. A server from before that sends none. */
  signed?: JobReceipt;
  /** The random number in `signed.texts`. Only the payer gets it. */
  blind?: string;
  /** How a program ended. It is part of what `answerHash` is taken over. */
  exit?: Exit;
}
export type AnswerEvent =
  | { type: "start"; job: string; ahead: number }
  /** A step the agent takes. `denied`: the sandbox refused it, in the system's own words. */
  | { type: "tool"; id: string; name: string; note: string; ok?: boolean; ms?: number; denied?: string }
  /** An editing agent starts on part `index` of the person's text. */
  | { type: "part"; index: number; total: number; source: string; sep: string }
  | { type: "text"; delta: string }
  /** A program's n-th second begins. */
  | { type: "second"; n: number }
  | ({ type: "exit" } & Exit)
  /** Whom it has hired for this, and what each was paid so far. */
  | { type: "tree"; tree: HireTree }
  | { type: "owed"; units: number }
  | { type: "done"; receipt: AnswerReceipt }
  | { type: "error"; code: string; message: string };

// ---------------------------------------------------------------- the owner's desk
export interface DeskJob extends AnswerReceipt {
  who: string;
  /** What the sandbox refused while it ran, in the system's words. */
  denied?: string[];
}
/** One answer while it is being written. */
export interface Live {
  id: string;
  agent: string;
  who: string;
  since: string;
  words: number;
  steps: { id: string; name: string; note: string; ok?: boolean; ms?: number; denied?: string }[];
}
export interface SeatNow {
  sub: string;
  who: string;
  every: "hour" | "week";
  /** Answers used in this period, of how many. */
  used: number;
  calls: number;
  /** Seconds: when this period ends, and when the seat does. */
  ends: number;
  until: number;
  /** What this period pays once it ends; "0" until the agent has answered in it. */
  pays: string;
}
/** What an owner sees about their own agents: GET /desk, from their own computer only. Amounts are contract units of USDC. */
export interface DeskView {
  live: Live[];
  jobs: DeskJob[];
  today: { answers: number; earned: string };
  earned: { answers: string; plans: string; /** Calls sold one by one. A server from before that says nothing. */ calls?: string };
  /** Signed on limits that are still open. */
  signed: string;
  seats: Record<string, SeatNow[]>;
  /** Periods that have ended, were used, and aren't claimed yet. */
  due: string;
  answered: number;
  claims: { sub: string; period: number; amount: string; receiptHash: string; hash: string; at: string }[];
  closed: { channel: string; hash: string; paid: string; back: string; at: string }[];
  sold?: { agent: string; call: number; amount: string; hash: string; at: string }[];
}
