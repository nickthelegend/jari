/**
 * The referee's tasks, answers and verdicts in TypeScript: the same encoding
 * (so hashes match what the contract hashes), the same check (so a receipt can
 * be re-derived anywhere) and the words for each verdict. No Node imports:
 * the browser, the worker process and the scripts share this file.
 */
import { hash, type xdr } from "@stellar/stellar-sdk";
import { big, num, sv } from "./scval.js";

export const LIMITS = { text: 4096, word: 40, quotes: 8, quote: 600, lines: 40 } as const;

export interface QuoteTask {
  kind: "quotes";
  text: string;
  /** Every quote must hold this word (ASCII case ignored); "" = any quote. */
  word: string;
  need: number;
  /** Shortest quote allowed, in bytes. */
  minLen: number;
}
export interface InvoiceTask {
  kind: "invoices";
  /** Amounts in cents (any fixed unit), all > 0. */
  lines: bigint[];
  payment: bigint;
}
export type RefTask = QuoteTask | InvoiceTask;

export interface Quote {
  /** Byte offset in the UTF-8 text. */
  at: number;
  text: string;
}
export type RefAnswer = { kind: "quotes"; quotes: Quote[] } | { kind: "invoices"; lines: number[] };

export const VerdictCode = { Pass: 0, TooFew: 1, TooShort: 2, NotInText: 3, NoWord: 4, Overlap: 5, BadLine: 6, WrongTotal: 7 } as const;

export interface Verdict {
  pass: boolean;
  code: number;
  item: number;
  at: bigint;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
export const utf8 = (s: string) => enc.encode(s);

const bytesVal = (s: string) => sv.bytes(utf8(s));

// ---------------------------------------------------------------- encoding

export function taskScVal(t: RefTask): xdr.ScVal {
  return t.kind === "quotes"
    ? sv.vec([sv.symbol("Quotes"), sv.struct({ text: bytesVal(t.text), word: bytesVal(t.word), need: sv.u32(t.need), min_len: sv.u32(t.minLen) })])
    : sv.vec([sv.symbol("Invoices"), sv.struct({ lines: sv.vec(t.lines.map((l) => sv.i128(l))), payment: sv.i128(t.payment) })]);
}

export function answerScVal(a: RefAnswer): xdr.ScVal {
  return a.kind === "quotes"
    ? sv.vec([sv.symbol("Quotes"), sv.vec(a.quotes.map((q) => sv.struct({ at: sv.u32(q.at), text: bytesVal(q.text) })))])
    : sv.vec([sv.symbol("Invoices"), sv.vec(a.lines.map((l) => sv.u32(l)))]);
}

export function verdictScVal(v: Verdict): xdr.ScVal {
  return sv.struct({ pass: sv.bool(v.pass), code: sv.u32(v.code), item: sv.u32(v.item), at: sv.i128(v.at) });
}

/** sha256 of a value's XDR: what the referee calls task_hash, answer_hash and report_hash. */
export function scHash(v: xdr.ScVal): string {
  return Buffer.from(hash(Buffer.from(v.toXDR()))).toString("hex");
}
export const taskHash = (t: RefTask) => scHash(taskScVal(t));
export const answerHash = (a: RefAnswer) => scHash(answerScVal(a));
export const verdictHash = (v: Verdict) => scHash(verdictScVal(v));

const str = (b: unknown) => dec.decode(b as Uint8Array);
/** Decoders for scValToNative output: an enum arrives as [tag, value]. */
export function toRefTask(o: any): RefTask {
  const [tag, v] = o as [string, any];
  if (tag === "Quotes") return { kind: "quotes", text: str(v.text), word: str(v.word), need: num(v.need), minLen: num(v.min_len) };
  return { kind: "invoices", lines: (v.lines as unknown[]).map(big), payment: big(v.payment) };
}
export function toAnswer(o: any): RefAnswer {
  const [tag, v] = o as [string, any];
  if (tag === "Quotes") return { kind: "quotes", quotes: (v as any[]).map((q) => ({ at: num(q.at), text: str(q.text) })) };
  return { kind: "invoices", lines: (v as unknown[]).map(num) };
}
export const toVerdict = (o: any): Verdict => ({ pass: Boolean(o.pass), code: num(o.code), item: num(o.item), at: big(o.at) });

// ------------------------------------------------------------------- check

const fail = (code: number, item: number, at: number | bigint): Verdict => ({ pass: false, code, item, at: BigInt(at) });
const lower = (b: number) => (b >= 65 && b <= 90 ? b + 32 : b);

function holds(hay: Uint8Array, word: Uint8Array): boolean {
  if (!word.length) return true;
  for (let i = 0; i + word.length <= hay.length; i++) if (word.every((w, k) => lower(w) === lower(hay[i + k]))) return true;
  return false;
}

/** The referee's check, line for line (packages/contracts/referee/src/lib.rs). */
export function judge(t: RefTask, a: RefAnswer): Verdict {
  if (t.kind !== a.kind) throw new Error("the answer is of the other kind");
  if (t.kind === "quotes" && a.kind === "quotes") {
    const text = utf8(t.text);
    const word = utf8(t.word);
    if (a.quotes.length < t.need) return fail(VerdictCode.TooFew, 0, a.quotes.length);
    let end = 0;
    for (const [i, q] of a.quotes.entries()) {
      const said = utf8(q.text);
      if (said.length < t.minLen) return fail(VerdictCode.TooShort, i, said.length);
      let same = 0;
      while (same < said.length && q.at + same < text.length && said[same] === text[q.at + same]) same++;
      if (same < said.length) return fail(VerdictCode.NotInText, i, q.at + same);
      if (!holds(said, word)) return fail(VerdictCode.NoWord, i, q.at);
      if (q.at < end) return fail(VerdictCode.Overlap, i, q.at);
      end = q.at + said.length;
    }
  } else if (t.kind === "invoices" && a.kind === "invoices") {
    let next = 0;
    let sum = 0n;
    for (const [i, l] of a.lines.entries()) {
      if (l < next || l >= t.lines.length) return fail(VerdictCode.BadLine, i, l);
      sum += t.lines[l];
      next = l + 1;
    }
    if (sum !== t.payment) return fail(VerdictCode.WrongTotal, 0, sum);
  }
  return { pass: true, code: VerdictCode.Pass, item: 0, at: 0n };
}

export const cents = (v: bigint) => `${v / 100n}.${(v % 100n).toString().padStart(2, "0")}`;

/** One plain sentence for a verdict. */
export function verdictText(v: Verdict, t: RefTask): string {
  switch (v.code) {
    case VerdictCode.Pass:
      return t.kind === "quotes" ? "Every quote is in the text, word for word." : `The invoices add up to exactly ${cents(t.payment)}.`;
    case VerdictCode.TooFew:
      return `Only ${v.at} ${v.at === 1n ? "quote" : "quotes"}; the job asked for ${t.kind === "quotes" ? t.need : 0}.`;
    case VerdictCode.TooShort:
      return `Quote ${v.item + 1} is only ${v.at} characters long.`;
    case VerdictCode.NotInText:
      return `Quote ${v.item + 1} is not what the text says.`;
    case VerdictCode.NoWord:
      return `Quote ${v.item + 1} does not mention “${t.kind === "quotes" ? t.word : ""}”.`;
    case VerdictCode.Overlap:
      return `Quote ${v.item + 1} repeats part of an earlier quote.`;
    case VerdictCode.BadLine:
      return `Entry ${v.item + 1} points at an invoice that is not there, or twice at the same one.`;
    case VerdictCode.WrongTotal:
      return t.kind === "invoices" ? `The invoices add up to ${cents(v.at)}, not ${cents(t.payment)}.` : "Wrong total.";
    default:
      return `Refused with code ${v.code}.`;
  }
}
