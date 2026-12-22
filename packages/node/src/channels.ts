/**
 * Pay as you go, from the owner's side. The book keeps the last signature each channel's payer gave; the contract pays
 * out exactly that, and sends the rest of the deposit back in the same transaction.
 */
import { CREDIT_UNITS, verifyCommitment, type Channel } from "@jari/sdk";
import { readJson, writeJson } from "./files.js";

export class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface Signed {
  channel: string;
  /** Ten-word units paid for so far, and their price in USDC units. */
  calls: number;
  cumulative: string;
  sig: string;
}
export interface Closed {
  hash: string;
  paid: string;
  back: string;
  at: string;
}
export interface Book {
  payer: string;
  commitKey: string;
  unitPrice: string;
  deposit: string;
  signed: Signed;
  /** Units delivered so far: the most this server may accept a signature for. */
  owed: number;
  /** Units this payer may be behind; drops to one after an answer they didn't pay up for. */
  credit: number;
  usedAt: number;
  closed?: Closed;
}

/** The refund wait has to leave the owner time to settle after a payer starts one. */
export const MIN_REFUND_WAIT = 600n;

export function checkChannel(ch: Channel, owner: string, token: string, unitPrice: bigint) {
  if (ch.payee !== owner) throw new Refused("not_payee", "This payment channel pays someone else.", 403);
  if (ch.token !== token) throw new Refused("wrong_token", "This payment channel isn't in USDC.", 403);
  if (ch.pricePerCall !== unitPrice) throw new Refused("wrong_price", "This payment channel was opened at another price. Open a new one.", 409);
  if (ch.refundWait < MIN_REFUND_WAIT) throw new Refused("short_wait", "This payment channel can be emptied too fast. Open a new one.", 409);
  if (ch.status !== "Open") throw new Refused("channel_not_open", "This limit is closed. Set a new one.", 409);
}

/** One signature: never less than the last, never more than was delivered, never over the deposit. */
export function checkSigned(b: Book, market: string, s: Signed) {
  const calls = Number(s.calls);
  if (!Number.isInteger(calls) || calls < b.signed.calls) throw new Refused("bad_calls", "That signature is for less than the last one.");
  if (calls > b.owed) throw new Refused("too_much", "That signature is for more than was delivered.");
  let cumulative: bigint;
  try {
    cumulative = BigInt(s.cumulative);
  } catch {
    throw new Refused("bad_amount", "The amount isn't a whole number of units.");
  }
  if (cumulative !== BigInt(calls) * BigInt(b.unitPrice)) throw new Refused("bad_amount", "The amount doesn't match the words.");
  if (cumulative > BigInt(b.deposit)) throw new Refused("over_deposit", "That is over the limit.", 402);
  if (!/^[0-9a-f]{128}$/.test(s.sig) || !verifyCommitment(b.commitKey, market, BigInt(s.channel), cumulative, calls, Buffer.from(s.sig, "hex")))
    throw new Refused("bad_signature", "The signature doesn't match this channel.", 401);
}

export class Channels {
  readonly books: Record<string, Book>;
  private waiters = new Map<string, Set<() => void>>();
  constructor(
    private readonly file: string,
    readonly market: string,
  ) {
    this.books = readJson<Record<string, Book>>(file) ?? {};
  }
  save() {
    writeJson(this.file, this.books);
  }
  open(ch: Channel, first: Signed): Book {
    const id = String(ch.id);
    const known = this.books[id];
    if (known) return known;
    const b: Book = {
      payer: ch.payer,
      commitKey: ch.commitKey,
      unitPrice: String(ch.pricePerCall),
      deposit: String(ch.deposit),
      signed: { channel: id, calls: 0, cumulative: "0", sig: "" },
      // a channel this server has no book for may already have been settled further
      owed: ch.calls,
      credit: CREDIT_UNITS,
      usedAt: Date.now(),
    };
    // a signature for nothing lets the owner close, and so refund, a channel that was never used
    checkSigned(b, this.market, first);
    if (first.calls < ch.calls) throw new Refused("behind", "This limit was used further than that. Set a new one.", 409);
    b.signed = first;
    this.books[id] = b;
    this.save();
    return b;
  }
  accept(s: Signed): Book {
    const b = this.books[s.channel];
    if (!b) throw new Refused("unknown_channel", "Ask something on this channel first.", 404);
    if (b.closed) throw new Refused("channel_closed", "This limit is closed.", 409);
    checkSigned(b, this.market, s);
    b.signed = { channel: s.channel, calls: s.calls, cumulative: s.cumulative, sig: s.sig };
    b.usedAt = Date.now();
    this.save();
    for (const w of this.waiters.get(s.channel) ?? []) w();
    return b;
  }
  /** Resolves true once `calls` units are signed for, false after `ms` or an abort. */
  async paidUp(id: string, calls: number, ms: number, signal?: AbortSignal): Promise<boolean> {
    const b = this.books[id];
    if (b.signed.calls >= calls) return true;
    return new Promise((done) => {
      const set = this.waiters.get(id) ?? new Set();
      this.waiters.set(id, set);
      const finish = (ok: boolean) => {
        clearTimeout(t);
        set.delete(look);
        signal?.removeEventListener("abort", quit);
        done(ok);
      };
      const look = () => b.signed.calls >= calls && finish(true);
      const quit = () => finish(false);
      const t = setTimeout(quit, ms);
      signal?.addEventListener("abort", quit, { once: true });
      if (signal?.aborted) quit();
      set.add(look);
    });
  }
}
