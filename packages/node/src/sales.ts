/**
 * One sealed call, sold on its own to another program over x402 (the shapes are in the SDK's one-call.ts).
 *
 * The buyer signs a transfer of test USDC straight to the agent's owner. This program checks it with x402's own package for
 * Stellar, sends it, pays the network fee, and answers with that one call. Everybody else still sees only its seal.
 *
 * A payment is for one agent and one call. Too little, a second time, for something else, or too late: it is refused before it
 * is sent, so nothing moves. And nobody pays for a call they never got: when one was paid and couldn't be handed over before it
 * ended, the money goes back.
 */
import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Asset, Operation, StrKey, Transaction, TransactionBuilder, scValToNative, type Keypair } from "@stellar/stellar-sdk";
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { ExactStellarScheme } from "@x402/stellar/exact/facilitator";
import { TESTNET, X402_NETWORK, callPath, credentialAddress, credentialNonce, fromUnits, horizonTx, nextCall, type CallMessage, type CallOnSale, type Jari, type SoldCall } from "@jari/sdk";
import type { Agent } from "./agents.js";
import type { Calls } from "./calls.js";
import { Refused } from "./channels.js";
import type { Say } from "./desk.js";
import { localDir, readJson, writeJson } from "./files.js";
import type { Owner } from "./owner.js";

/** Somebody who starts to pay later than this before a call's end would hardly get anything for it. */
const LAST_ORDERS = 300;
/** And with less than this left, a payment isn't sent any more: it takes up to a minute to land. */
const LAST_SEND = 120;
/** How long a payment stays valid, in seconds. */
const VALID = 60;
/** The most the owner pays the network for taking one payment: 0.2 test XLM. Normally it is under 0.01. */
const MOST_FEE = 2_000_000;
/** What is remembered: every sale of a call that is still sealed, and this many older ones. */
const KEEP = 2_000;

/** A transaction that was signed. Its hash is written down before it is sent, so a crash in between can't lose it. */
interface Sent {
  hash: string;
  /** Seconds: after this it can't land any more. */
  until: number;
}
export interface Sale {
  agent: string;
  call: number;
  endsAt: number;
  who: string;
  amount: string;
  /** Of the buyer's signature. The ledger takes each one once. */
  nonce: string;
  at: string;
  /** `paying`: on its way. `paid`: the owner has it. `returning`, `returned`: the buyer never got the call. */
  state: "paying" | "paid" | "returning" | "returned";
  tx?: Sent;
  back?: Sent;
  /** The call has been handed over: nothing goes back after that. */
  got?: true;
}
/** 402: what it costs, for a program to read. */
export class PaymentNeeded extends Refused {
  constructor(
    readonly terms: PaymentRequired,
    message: string,
    code = "payment_required",
  ) {
    super(code, message, 402);
  }
  get header() {
    return encodePaymentRequiredHeader(this.terms);
  }
}
const now = () => Math.floor(Date.now() / 1000);
const usd = (units: string | bigint) => fromUnits(BigInt(units));
const clock = (at: number) => `${new Date(at * 1000).toISOString().slice(11, 16)} UTC`;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
/** Why x402's check said no, for whoever has to do something about it. */
const REASONS: Record<string, string> = {
  invalid_exact_stellar_payload_wrong_recipient: "It pays somebody else.",
  invalid_exact_stellar_payload_wrong_asset: "It isn't in test USDC.",
  invalid_exact_stellar_payload_simulation_failed: "The ledger wouldn't take it: the wallet has too little test USDC, or this payment was used before.",
  invalid_exact_stellar_signature_expiration_too_far: `It stays valid for too long. ${VALID} seconds is the most.`,
  invalid_exact_stellar_payload_missing_payer_signature: "It isn't signed by the wallet that pays.",
  invalid_exact_stellar_payload_facilitator_is_payer: "The agent's owner can't buy from themselves.",
  invalid_exact_stellar_payload_fee_exceeds_maximum: "Stellar's fees are too high right now.",
  unexpected_verify_error: "Stellar can't be read now. Try again in a minute.",
};

const file = () => resolve(localDir(), "node/sales.json");
/** The payments that stayed with this folder's owner. They are ordinary payments on Stellar, so only this book says what for, and only of the last 2,000. */
export const soldCalls = () => (readJson<Sale[]>(file()) ?? []).filter((s) => s.state === "paid");

export class Sales {
  private readonly file = file();
  private readonly book: Sale[];
  /** Sales that this very process is working on. */
  private readonly busy = new Set<Sale>();
  constructor(
    private readonly c: Jari,
    private readonly owner: Owner,
    private readonly calls: Calls,
    private readonly online: (a: Agent) => { state: string; reason?: string },
    private readonly say: Say,
  ) {
    this.book = readJson<Sale[]>(this.file) ?? [];
  }
  private save() {
    const old = this.book.length - KEEP;
    if (old > 0) this.book.splice(0, this.book.length, ...this.book.filter((s, i) => i >= old || s.endsAt > now() || s.state === "paying" || s.state === "returning"));
    writeJson(this.file, this.book);
  }

  // ---------------------------------------------------------------- what is on sale
  /** The newest call there is still something to do with, or the one a payment names. */
  private onSale(agent: Agent, index?: number): CallMessage {
    if (!agent.trades?.one) throw new Refused("not_sold", `${agent.name} doesn't sell its calls one by one. Rent it to see them.`, 404);
    const is = this.online(agent);
    if (is.state !== "online") throw new Refused("offline", `${agent.name} is offline: ${is.reason ?? "try again later"}. Nothing was paid.`, 503);
    const sealed = this.calls.of(agent.id);
    if (index === undefined) {
      const m = sealed.find((x) => x.endsAt - now() > LAST_ORDERS);
      if (!m) throw new Refused("no_call", `${agent.name} has no sealed call to sell now. Its next one is due at ${clock(nextCall(agent.trades, now()))}.`, 409);
      return m;
    }
    const m = sealed.find((x) => x.index === index);
    if (!m) throw new Refused("no_call", `${agent.name} has no call ${index}. Nothing was paid.`, 404);
    if (m.endsAt - now() < LAST_SEND) throw new Refused("too_late", `Call ${index} ${m.endsAt <= now() ? "is over" : "is about to end"}. Nothing was paid.`, 410);
    return m;
  }
  /** What a buyer has to sign for, to the letter. Nothing in it says what the call is. */
  private terms(agent: Agent, m: CallMessage): PaymentRequirements {
    const extra: CallOnSale = { areFeesSponsored: true, agent: agent.id, call: m.index, seal: m.hash, size: m.size, startsAt: m.startsAt, endsAt: m.endsAt };
    return { scheme: "exact", network: X402_NETWORK, asset: TESTNET.usdc.sac, amount: agent.trades!.one!, payTo: this.owner.address, maxTimeoutSeconds: VALID, extra: { ...extra } };
  }
  private ask(agent: Agent, m: CallMessage, why?: string, code?: string): PaymentNeeded {
    const terms = this.terms(agent, m);
    const price = `${agent.name}'s call ${m.index} costs ${usd(terms.amount)} test USDC. It is sealed on Stellar and ends at ${clock(m.endsAt)}.`;
    const url = `${this.owner.o.endpoint.replace(/\/$/, "")}${callPath(agent.id)}`;
    return new PaymentNeeded({ x402Version: 2, error: why ?? "PAYMENT-SIGNATURE header is required", resource: { url, description: price, mimeType: "application/json" }, accepts: [terms] }, why ? `${why} Nothing was paid.` : price, code);
  }

  // ---------------------------------------------------------------- selling one
  /** Without a payment it says what one costs. `got` is for when the answer has left: until then the money can go back. */
  async next(agent: Agent, payment: string | undefined): Promise<{ sold: SoldCall; header: string; got: () => void }> {
    if (!payment) throw this.ask(agent, this.onSale(agent));
    const p = readPayment(payment, this.c.chain.net.passphrase);
    const of = p.payload.accepted?.extra as Partial<CallOnSale> | undefined;
    if (of?.agent !== agent.id || !Number.isSafeInteger(of?.call)) throw this.ask(agent, this.onSale(agent), typeof of?.agent === "string" && of.agent !== agent.id ? "That payment is for another agent." : "That payment names no call.", "wrong_call");
    const m = this.onSale(agent, of.call);
    const terms = this.terms(agent, m);
    const fresh = () => {
      if (this.book.some((s) => s.nonce === p.nonce && s.who === p.who)) throw new Refused("used", "That payment was used already, and it is good for one call. Nothing more was paid. Whoever made it can ask for that call again with a signature.", 409);
      if (this.of(agent.id, m.index, p.who)) throw new Refused("bought", `This wallet has bought call ${m.index} already. Nothing more was paid. It can ask for the call again with a signature.`, 409);
    };
    fresh();
    if (!isDeepStrictEqual(p.payload.accepted, terms)) throw this.ask(agent, m, "Those aren't the terms of this call.", "wrong_terms");
    if (p.amount !== BigInt(terms.amount)) throw this.ask(agent, m, `That pays ${usd(p.amount)} test USDC, and the call costs ${usd(terms.amount)}.`, "wrong_amount");
    if (!StrKey.isValidEd25519PublicKey(p.who)) throw this.ask(agent, m, "Only an ordinary Stellar account can buy a call.", "wrong_payer");

    const { isValid, invalidReason = "" } = await this.till().verify(p.payload, terms);
    if (!isValid) throw this.ask(agent, m, REASONS[invalidReason] ?? `The payment isn't valid: ${invalidReason}.`, "bad_payment");
    // from here to the push nothing waits, so two payments at once can't both get past it
    fresh();
    const sale: Sale = { agent: agent.id, call: m.index, endsAt: m.endsAt, who: p.who, amount: terms.amount, nonce: p.nonce, at: new Date().toISOString(), state: "paying" };
    this.book.push(sale);
    this.busy.add(sale);
    try {
      this.save();
      const why = await this.owner.alone((key) => this.settle(agent, sale, p.payload, terms, key));
      if (sale.state !== "paid") throw this.ask(agent, m, why, "bad_payment");
      this.say({ kind: "paid", text: `${usd(sale.amount)} USDC for call ${m.index} of ${agent.name}, bought by ${p.who.slice(0, 4)}…${p.who.slice(-4)}`, tx: sale.tx!.hash, amount: sale.amount });
      if (m.endsAt <= now()) throw new Refused("returned", `The payment took so long that call ${m.index} is over. Your ${usd(sale.amount)} USDC goes back in a minute.`, 410);
      return { got: () => this.handOver(sale), sold: { call: m, paid: sale.amount, tx: sale.tx!.hash }, header: encodePaymentResponseHeader({ success: true, transaction: sale.tx!.hash, network: X402_NETWORK, payer: p.who, amount: sale.amount }) };
    } finally {
      this.busy.delete(sale);
    }
  }
  /** x402's own check and settlement for Stellar. `key` is there only when it settles. */
  private till(key?: Keypair, signed?: (tx: Sent) => void) {
    const { rpcUrl: url, horizonUrl } = this.c.chain.net;
    return new ExactStellarScheme(
      [
        {
          address: this.owner.address,
          signAuthEntry: () => Promise.reject(new Error("The owner signs no payment of its own here.")),
          signTransaction: async (xdr, o) => {
            const tx = TransactionBuilder.fromXDR(xdr, o?.networkPassphrase ?? this.c.chain.net.passphrase) as Transaction;
            if (!key) throw new Error("A check signs nothing.");
            signed?.({ hash: hex(tx.hash()), until: Number(tx.timeBounds!.maxTime) });
            tx.sign(key);
            return { signedTxXdr: tx.toXDR(), signerAddress: this.owner.address };
          },
        },
      ],
      { rpcConfig: { url, horizonUrl }, maxTransactionFeeStroops: MOST_FEE },
    );
  }
  /** Sends the payment. Returns why nothing was paid; then the sale is out of the book again. */
  private async settle(agent: Agent, sale: Sale, payload: PaymentPayload, terms: PaymentRequirements, key: Keypair): Promise<string> {
    const off = (why: string) => (this.drop(sale), why);
    try {
      this.onSale(agent, sale.call); // it may have waited in line
    } catch (e) {
      this.drop(sale);
      throw e;
    }
    const r = await this.till(key, (tx) => {
      sale.tx = tx;
      this.save();
    }).settle(payload, terms);
    if (r.success) return this.is(sale, "paid"), "";
    const why = r.errorReason ?? "";
    if (!sale.tx || why.startsWith("settle_exact_stellar_transaction_submission_")) return off(REASONS[why] ?? "Stellar didn't take the payment.");
    // it was sent, and x402's package can't tell a failed transaction from a silent server
    let landed: boolean | null = null;
    for (let i = 0; landed === null && i < 5; i++) {
      if (i) await sleep(2000);
      landed = await this.landed(sale.tx).catch(() => null);
    }
    if (landed === false) return off("The payment failed on Stellar.");
    if (landed) return this.is(sale, "paid"), "";
    throw new Refused("unsure", `Stellar hasn't said whether the payment arrived (${sale.tx.hash}). Don't pay again. Ask for call ${sale.call} with a signature in a minute: if the payment arrived, you get it. If the call ends before that, the money comes back.`, 503);
  }
  /** true, false, or null while nobody can know yet. */
  private async landed(tx: Sent): Promise<boolean | null> {
    const { horizonUrl } = this.c.chain.net;
    // read first: a payment that isn't there although ledgers from after its last second are, never arrived
    const newest = (await fetch(`${horizonUrl}/ledgers?order=desc&limit=1`, { signal: AbortSignal.timeout(12_000) }).then((r) => r.json())) as { _embedded?: { records: { closed_at: string }[] } };
    const got = await horizonTx(tx.hash, horizonUrl);
    if (got) return got.successful;
    return Date.parse(newest._embedded?.records[0]?.closed_at ?? "") / 1000 > tx.until + 30 ? false : null;
  }
  private is(sale: Sale, state: Sale["state"]) {
    sale.state = state;
    this.save();
  }
  private drop(sale: Sale) {
    this.book.splice(this.book.indexOf(sale), 1);
    this.save();
  }
  private readonly of = (agent: string, call: number, who: string) => this.book.find((s) => s.agent === agent && s.call === call && s.who === who);
  private handOver(sale: Sale) {
    if (sale.got) return;
    sale.got = true;
    this.save();
  }

  // ---------------------------------------------------------------- afterwards
  /** Refuses whoever has no sale here at all. */
  bought(agent: Agent, call: number, who: string): Sale {
    const s = this.of(agent.id, call, who);
    if (!s) throw new Refused("not_bought", `This wallet hasn't bought call ${call} of ${agent.name}.`, 403);
    return s;
  }
  /** Whoever bought a call may read it again, and gets it here when the first answer was lost. */
  async again(agent: Agent, call: number, who: string): Promise<CallMessage> {
    const open = this.bought(agent, call, who);
    if (open.state === "paying" && !this.busy.has(open)) await this.look(open);
    const s = this.bought(agent, call, who);
    if (s.state === "paying") throw new Refused("unsure", "Stellar hasn't said yet whether the payment arrived. Ask again in a minute.", 503);
    if (s.state !== "paid" || (!s.got && s.endsAt <= now())) throw new Refused("returned", `Call ${call} ended before you got it, so your ${usd(s.amount)} USDC ${s.state === "returned" ? "went" : "goes"} back.`, 410);
    const m = this.calls.of(agent.id).find((x) => x.index === call);
    if (!m) throw new Refused("no_call", `Call ${call} isn't on this server any more.`, 404);
    this.handOver(s);
    return m;
  }
  /** What became of a payment nobody was sure of. */
  private async look(s: Sale) {
    const landed = s.tx ? await this.landed(s.tx) : false;
    if (landed === false) this.drop(s);
    else if (landed) this.is(s, "paid");
  }
  /** Every half minute: looks what became of open payments, and sends the money back for calls that ended before their buyer got them. */
  async tick(retry: (what: string, job: () => Promise<unknown>) => Promise<void>) {
    for (const s of [...this.book]) {
      const back = (s.state === "paid" && !s.got && s.endsAt <= now()) || s.state === "returning";
      if (this.busy.has(s) || !(back || s.state === "paying")) continue;
      this.busy.add(s);
      await retry(back ? `send back the money for call ${s.call} of ${s.agent} to ${s.who}` : `look for the payment for call ${s.call} of ${s.agent}`, () => (back ? this.giveBack(s) : this.look(s))).finally(() => this.busy.delete(s));
    }
  }
  private async giveBack(s: Sale) {
    if (s.state === "returning" && s.back) {
      const landed = await this.landed(s.back);
      if (landed === null) return;
      if (landed) return this.is(s, "returned");
      s.back = undefined;
    }
    this.is(s, "returning");
    const { chain } = this.c;
    await this.owner.send(async (key) => {
      const tx = new TransactionBuilder(await chain.server.getAccount(this.owner.address), { fee: "10000", networkPassphrase: chain.net.passphrase })
        .addOperation(Operation.payment({ destination: s.who, asset: new Asset(TESTNET.usdc.code, TESTNET.usdc.issuer), amount: usd(s.amount) }))
        .setTimeout(120)
        .build();
      tx.sign(key);
      s.back = { hash: hex(tx.hash()), until: Number(tx.timeBounds!.maxTime) };
      this.save();
      return chain.send(tx, "money back for a call", undefined, Date.now());
    });
    this.is(s, "returned");
    this.say({ kind: "paid", text: `${usd(s.amount)} USDC back to ${s.who.slice(0, 4)}…${s.who.slice(-4)}: call ${s.call} of ${s.agent} ended before they got it`, tx: s.back!.hash });
  }
  /** What the owner has earned this way, the newest first. */
  get sold() {
    return this.book.filter((s) => s.state === "paid").map((s) => ({ agent: s.agent, call: s.call, amount: s.amount, hash: s.tx!.hash, at: s.at })).reverse();
  }
}

/** Who pays, how much, and the number of the signature. x402's package checks everything else, and all of this again. */
function readPayment(header: string, passphrase: string): { payload: PaymentPayload; who: string; amount: bigint; nonce: string } {
  try {
    const payload = decodePaymentSignatureHeader(header);
    const op = new Transaction((payload.payload as { transaction: string }).transaction, passphrase).operations[0];
    if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") throw new Error("not a payment");
    const [who, , amount] = op.func.invokeContract.args.map((a) => scValToNative(a));
    const signature = op.auth?.find((a) => credentialAddress(a) === who);
    if (typeof who !== "string" || typeof amount !== "bigint" || !signature) throw new Error("not a payment");
    return { payload, who, amount, nonce: String(credentialNonce(signature)) };
  } catch {
    throw new Refused("bad_payment", "PAYMENT-SIGNATURE isn't an x402 payment on Stellar. Nothing was paid.");
  }
}
