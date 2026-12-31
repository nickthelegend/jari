/**
 * Build, simulate, sign, send and poll Soroban calls.
 *
 * - `read` simulates a view call from a read-only source account.
 * - `submit` simulates, signs every auth entry that belongs to an address
 *   other than the source with the matching extra signer (`authorizeEntry`,
 *   which handles the v1, V2 and with-delegates address credentials current
 *   testnet returns), re-simulates with the signed entries so resources
 *   include signature checks, assembles, signs, sends and polls.
 * - Every failure throws a `JariError` naming the contract error from
 *   ERRORS.md (when the failing contract is a Jari contract).
 */
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET, UNIT, type NetworkConfig } from "./network.js";
import { ERRORS, JariError, type ContractKind } from "./errors.js";
import { SentError, hashesOf, payWith, sendOnce, spendable, type Payable } from "./fee-bump.js";
import { OutOfReachError, topUp } from "./top-up.js";

/** The most a normal transaction can offer: its fee is a 32-bit number of stroops, about 429.5 XLM. A dearer call goes in a fee bump. */
export const FEE_LIMIT = 4_294_967_295n;
/**
 * Percent offered on top of every simulated fee. Storage rent follows the size of the whole ledger and can rise between
 * the simulation and the ledger that runs the tx. The network gives back whatever part of it is not used.
 */
export const FEE_MARGIN = 5n;
/**
 * And never less than this on top: 0.1 XLM. A call that only refreshes storage is priced near nothing, and one ledger later
 * the same call can cost seven times as much (0.005 to 0.035 XLM, seen on testnet on Dec 22).
 */
export const FEE_FLOOR = 1_000_000n;

/** The fee to offer for a simulated cost. The margin never pushes a call that fits a normal transaction out of it. */
export function feeFor(resourceFee: bigint, margin = FEE_MARGIN): { resource: bigint; cost: bigint } {
  const base = BigInt(BASE_FEE);
  const cost = resourceFee + base;
  const part = (resourceFee * margin + 99n) / 100n;
  // a second try asks for more percent, and gets as much more floor; a test that underbids on purpose gets none
  const floor = margin > 0n ? (FEE_FLOOR * margin) / FEE_MARGIN : part;
  const resource = resourceFee + (part > floor ? part : floor);
  return { resource: cost <= FEE_LIMIT && resource + base > FEE_LIMIT ? FEE_LIMIT - base : resource, cost };
}

/** True when the network stopped a tx because the refundable part of its fee ran out. */
export function isFeeShort(result: xdr.TransactionResult): boolean {
  const top: any = result.result;
  const r: any = top?.innerResultPair?.result?.result ?? top; // inside a fee bump
  const ops: any[] = r?.results ?? [];
  return ops.some((o) => o?.tr?.invokeHostFunctionResult?.type === "invokeHostFunctionInsufficientRefundableFee");
}

/** Under 1 XLM a wallet that has any can pay, and asking first would cost a request for every call. */
const WORTH_ASKING = 10_000_000n;
class ShortError extends Error {
  constructor(
    /** Stroops missing, and what the call costs. */
    readonly short: bigint,
    readonly cost: bigint,
  ) {
    super("This wallet can't pay for the next step");
  }
}

export interface Submitted<T = unknown> {
  hash: string;
  ledger: number;
  returnValue: T;
  latencyMs: number;
  /** Fee charged, in stroops (from the tx result). */
  feeCharged?: string;
}

export interface SubmitOptions<T> {
  /** Signers for auth entries of addresses other than the source. */
  signers?: Keypair[];
  /** Decode the return value; defaults to the raw ScVal. */
  decode?: (v: xdr.ScVal) => T;
  /** Label used in error messages. */
  label?: string;
  /** Ledgers the signed auth entries stay valid (default 100). */
  authLedgers?: number;
  /** Called with the simulated network cost (stroops) before anything is signed. Throw to stop. */
  onCost?: (stroops: bigint) => void | Promise<void>;
  /** Percent offered on top of the simulated fee (default FEE_MARGIN). */
  feeMargin?: bigint;
}

/** Who signs an auth entry and with which number, across every address-credential variant. */
function credentials(a: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | null {
  const c: any = a.credentials;
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return c.address;
    case "sorobanCredentialsAddressV2":
      return c.addressV2;
    case "sorobanCredentialsAddressWithDelegates":
      return c.addressWithDelegates.addressCredentials;
    default:
      return null;
  }
}
/** Address an auth entry authorises for. */
export function credentialAddress(a: xdr.SorobanAuthorizationEntry): string | null {
  const c = credentials(a);
  return c && Address.fromScAddress(c.address).toString();
}
/** Its number: the ledger takes each one once from the same address. */
export const credentialNonce = (a: xdr.SorobanAuthorizationEntry): bigint | null => credentials(a)?.nonce ?? null;

function isForeign(a: xdr.SorobanAuthorizationEntry, source: string): boolean {
  const who = credentialAddress(a);
  return who !== null && who !== source;
}

/**
 * Sign every auth entry whose address is not `source` with the matching
 * signer. Source-account entries and entries for the source pass through.
 * Throws a readable error naming the address when no signer matches.
 */
export async function signAuthEntries(
  entries: xdr.SorobanAuthorizationEntry[],
  o: { source: string; signers: Keypair[]; validUntilLedger: number; passphrase: string; label?: string },
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const out: xdr.SorobanAuthorizationEntry[] = [];
  for (const a of entries) {
    if (!isForeign(a, o.source)) {
      out.push(a);
      continue;
    }
    const who = credentialAddress(a)!;
    const kp = o.signers.find((k) => k.publicKey() === who);
    if (!kp) throw new JariError(`${o.label ?? "call"}: needs a signature from ${who}, which is not the source and no signer was given`, { stage: "simulation" });
    out.push(await authorizeEntry(a, kp, o.validUntilLedger, o.passphrase));
  }
  return out;
}

/** The longest one question to a public server may take. A server that never answers would otherwise hold a page for minutes. */
export const ANSWER_MS = 12_000;
/**
 * The public RPC refuses work while its queue is full, and now and then it doesn't answer; that is a wait, not an answer. Its own words say
 * so, or the HTTP status. A number somewhere in a text doesn't, and what a contract answered is an answer: "Error(Contract, #503)".
 */
export function isBusy(e: unknown): boolean {
  const { message, response } = (typeof e === "string" ? { message: e } : (e ?? {})) as { message?: unknown; response?: { status?: unknown } };
  const text = String(message ?? "");
  if (/Error\(\w+, /.test(text)) return false;
  return [429, 502, 503, 504].includes(response?.status as number) || /queue full|queue limit|retry later|too many requests|(status code|HTTP) (429|502|503|504)\b|timeout of \d+ ?ms|timed out|due to timeout|fetch failed|failed to fetch|network error|socket|ECONNRESET/i.test(text);
}

/** One ledger, and a little more. */
const LEDGER_MS = 6000;
/** A simulation, so nothing was sent, that didn't find a contract or its data. The public RPC's nodes can be a ledger apart. */
export const isMissing = (d?: { stage?: string; code?: number; raw?: string }): boolean =>
  d?.stage === "simulation" && d.code === undefined && /Error\(Storage, MissingValue\)/.test(d.raw ?? "");

/** Retry reads that the RPC was too busy to take. Never used for sending a transaction. */
export async function patient<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i + 1 >= tries || !isBusy(e)) throw e;
      await new Promise((r) => setTimeout(r, 350 * 2 ** i + Math.random() * 250));
    }
  }
}

/** The library says "Account not found" whenever it couldn't read one, also when no answer came. Here only the ledger's answer says that; a request without an answer keeps its own error. */
class Server extends rpc.Server {
  override async getAccountEntry(address: string): Promise<xdr.AccountEntry> {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));
    const [entry] = (await this.getLedgerEntries(key)).entries;
    if (entry?.val.type !== "account") throw new Error(`Account not found: ${address}`);
    return entry.val.account;
  }
}

type Landed = rpc.Api.GetSuccessfulTransactionResponse;
/** One payment, and every try at it. */
export interface Payment {
  tries: number;
  /** On its way: where to look for it, and when it can't arrive any more (seconds). */
  sent?: { hashes: string[]; until: number; read: (hash: string, got: Landed) => Submitted<any> };
  done?: Submitted<any>;
}

export class Chain {
  /** Payments that are being made, or were sent and not seen since, by what they are for. */
  private readonly payments = new Map<string, Payment>();
  private beforeSend?: (hashes: string[], until: number) => void;
  /** Shared RPC and in-flight payment map, separate per-action cancellation and top-up callbacks. */
  guarded(beforeSend: (hashes: string[], until: number) => void): Chain {
    const scoped: Chain = Object.create(this);
    scoped.beforeSend = beforeSend;
    return scoped;
  }
  readonly server: rpc.Server;
  readonly net: NetworkConfig;
  /** contract id -> Jari contract kind, for naming errors. */
  readonly kinds = new Map<string, ContractKind>();
  /** An existing account used as the source of read-only simulations. */
  readAccount: string;
  /** Called while a wallet that can't pay for its next step gets more test XLM, once for each top-up. */
  onTopUp?: (i: number, of: number) => void;

  constructor(opts: Partial<NetworkConfig> & { readAccount?: string; kinds?: Record<string, ContractKind> } = {}) {
    this.net = {
      rpcUrl: opts.rpcUrl ?? TESTNET.rpcUrl,
      horizonUrl: opts.horizonUrl ?? TESTNET.horizonUrl,
      passphrase: opts.passphrase ?? TESTNET.passphrase,
      explorer: opts.explorer ?? TESTNET.explorer,
      explorerApi: opts.explorerApi ?? TESTNET.explorerApi,
    };
    this.server = new Server(this.net.rpcUrl, { allowHttp: this.net.rpcUrl.startsWith("http://"), timeout: ANSWER_MS });
    // Any funded account works as a simulation source; reads never send.
    this.readAccount = opts.readAccount ?? "GAURBHL4NWIORDYGNHYLXOUIRHRQDJUY7KF27TVYBPGNBH7WKIE2SYTU";
    for (const [id, k] of Object.entries(opts.kinds ?? {})) this.kinds.set(id, k);
  }

  call(contractId: string, fn: string, args: xdr.ScVal[]): xdr.Operation {
    return new Contract(contractId).call(fn, ...args);
  }

  /** Simulate a view call and decode its return value. */
  async read<T = xdr.ScVal>(contractId: string, fn: string, args: xdr.ScVal[], decode?: (v: xdr.ScVal) => T): Promise<T> {
    const tx = new TransactionBuilder(new Account(this.readAccount, "0"), { fee: BASE_FEE, networkPassphrase: this.net.passphrase })
      .addOperation(this.call(contractId, fn, args))
      .setTimeout(30)
      .build();
    const sim = await patient(async () => {
      const r = await this.server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(r) && isBusy(new Error(r.error))) throw new Error(r.error);
      return r;
    });
    if (rpc.Api.isSimulationError(sim)) throw this.simError(sim, `${fn} (read)`, contractId);
    const rv = sim.result?.retval ?? xdr.ScVal.scvVoid();
    return decode ? decode(rv) : (rv as unknown as T);
  }

  /**
   * Persistent storage entries of one contract, read straight from the ledger:
   * 200 per request and no simulation. null = no live entry under that key.
   */
  async entries(contractId: string, keys: xdr.ScVal[]): Promise<(xdr.ScVal | null)[]> {
    const contract = new Address(contractId).toScAddress();
    const lk = keys.map((key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key, durability: xdr.ContractDataDurability.persistent })));
    const at = new Map(lk.map((k, i) => [k.toXDR("base64"), i]));
    const out: (xdr.ScVal | null)[] = keys.map(() => null);
    for (let i = 0; i < lk.length; i += 200) {
      const res = await patient(() => this.server.getLedgerEntries(...lk.slice(i, i + 200)));
      for (const e of res.entries) {
        const j = at.get(e.key.toXDR("base64"));
        if (j !== undefined && e.val.type === "contractData") out[j] = e.val.contractData.val;
      }
    }
    return out;
  }

  /**
   * What the network would charge for this call now, in stroops. Nothing is
   * signed or sent; `source` does not have to exist unless the call moves its money.
   */
  async cost(op: xdr.Operation, source = this.readAccount): Promise<bigint> {
    const tx = new TransactionBuilder(new Account(source, "0"), { fee: BASE_FEE, networkPassphrase: this.net.passphrase }).addOperation(op).setTimeout(30).build();
    const sim = await patient(() => this.server.simulateTransaction(tx));
    const label = opOrFn(op);
    if (rpc.Api.isSimulationError(sim)) throw this.simError(sim, label, opContract(op));
    return feeFor(BigInt(sim.minResourceFee)).cost;
  }

  /** Simulate an op as `source` would send it (no signing). */
  async simulate(source: string, op: xdr.Operation): Promise<rpc.Api.SimulateTransactionResponse> {
    const account = await this.server.getAccount(source);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.net.passphrase })
      .addOperation(op)
      .setTimeout(120)
      .build();
    return this.server.simulateTransaction(tx);
  }

  /**
   * Makes one payment, however often it is tried. `key` says who pays for what. A try that finds an earlier one on its way
   * waits for that one and gives back its result. It pays only when the ledger says that the earlier one failed, or that its
   * time is over. Two tries at once are safe too: `send` looks here again in the moment before it sends.
   */
  async once<T>(key: string, job: (p: Payment) => Promise<Submitted<T>>): Promise<Submitted<T>> {
    const p = this.payments.get(key) ?? { tries: 0 };
    this.payments.set(key, p);
    p.tries++;
    try {
      return (await this.earlier(p)) ?? (await job(p));
    } finally {
      if (--p.tries === 0 && (p.done || !p.sent)) this.payments.delete(key);
    }
  }
  /** The result of an earlier try, or null when there is none and there never will be. */
  private async earlier(p: Payment): Promise<Submitted<any> | null> {
    for (const t0 = Date.now(); p.sent && !p.done; await new Promise((r) => setTimeout(r, 1500))) {
      const { hashes, until, read } = p.sent;
      const got = await Promise.all(hashes.map((h) => this.server.getTransaction(h))).catch(() => null);
      const i = got?.findIndex((g) => g.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) ?? -1;
      const it = got?.[i];
      if (it?.status === rpc.Api.GetTransactionStatus.SUCCESS) return (p.done ??= read(hashes[i], it));
      // a ledger that closed after its last second doesn't have it: it can't arrive any more
      if (it || got?.every((g) => g.latestLedgerCloseTime > until + 20)) {
        if (p.sent?.hashes === hashes) p.sent = undefined;
        break;
      }
      if (Date.now() - t0 > 60_000) throw new SentError(hashes[0], "an earlier try isn't on the ledger yet");
    }
    return p.done ?? null;
  }

  /**
   * Build, simulate, sign auth, send and poll one contract call.
   * The same call from the same wallet at the same time is one payment, and both callers get the same result (see `once`).
   *
   * New jobs and intents take the next number, so two callers in the same
   * ledger simulate the same number and the later one touches an entry it never
   * declared. The host rolls that back with no contract error; nothing moved, so
   * it is simulated and sent again. A contract's own refusal is never retried.
   * A fee that ran short is simulated again and sent once more with three times the margin.
   * A wallet that can't pay for the call gets more test XLM first, and the call is simulated again.
   * A contract made a moment ago may be missing on the node that answers: it is asked again twice, seconds later.
   */
  async submit<T = xdr.ScVal>(source: Keypair, op: xdr.Operation, opts: SubmitOptions<T> = {}): Promise<Submitted<T>> {
    return this.once(`${source.publicKey()} ${op.toXDR("base64")}`, (p) => this.submitting(source, op, opts, p)).catch((e) => {
      throw e instanceof SentError ? this.unsure(e, opts.label ?? opOrFn(op)) : e;
    });
  }
  private async submitting<T>(source: Keypair, op: xdr.Operation, opts: SubmitOptions<T>, p: Payment): Promise<Submitted<T>> {
    const t0 = Date.now();
    let margin = opts.feeMargin ?? FEE_MARGIN;
    let short = false;
    let missing = 0;
    for (let i = 0; ; i++) {
      try {
        return await this.submitOnce(source, op, opts, t0, margin, p);
      } catch (e) {
        if (e instanceof ShortError) {
          await this.getMore(source.publicKey(), e, opts.label ?? opOrFn(op));
          continue;
        }
        const d = e instanceof JariError ? e.detail : undefined;
        if (d?.feeShort) {
          if (short) throw e;
          short = true;
          margin = 3n * FEE_MARGIN;
          continue;
        }
        if (isMissing(d) && missing++ < 2) {
          await new Promise((r) => setTimeout(r, LEDGER_MS));
          continue;
        }
        if (!d || d.stage !== "chain" || !d.ledger || d.code !== undefined || i >= 5) throw e;
        await new Promise((r) => setTimeout(r, Math.random() * 3000));
      }
    }
  }

  private async getMore(wallet: string, e: ShortError, label: string) {
    try {
      await topUp(this.server, wallet, e.short, { onEach: this.onTopUp, horizon: this.net.horizonUrl });
    } catch (x) {
      if (x instanceof OutOfReachError) throw new JariError(`${label}: storing this costs ${(e.cost / UNIT).toLocaleString("en-US")} test XLM right now, more than the faucet can give one wallet. Nothing was sent.`, { stage: "fee" });
      throw x;
    }
  }

  private async submitOnce<T>(source: Keypair, op: xdr.Operation, opts: SubmitOptions<T>, t0: number, margin: bigint, p: Payment): Promise<Submitted<T>> {
    const label = opts.label ?? opOrFn(op);
    const target = opContract(op);
    const account = await patient(() => this.server.getAccount(source.publicKey()));
    const build = (o: xdr.Operation, seq: Account) =>
      new TransactionBuilder(seq, { fee: BASE_FEE, networkPassphrase: this.net.passphrase }).addOperation(o).setTimeout(120).build();

    let tx = build(op, new Account(account.accountId(), account.sequenceNumber()));
    let sim = await patient(() => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw this.simError(sim, label, target);

    const auth = sim.result?.auth ?? [];
    if (auth.some((a) => isForeign(a, source.publicKey()))) {
      const latest = await patient(() => this.server.getLatestLedger());
      const signed = await signAuthEntries(auth, {
        source: source.publicKey(),
        signers: opts.signers ?? [],
        validUntilLedger: latest.sequence + (opts.authLedgers ?? 100),
        passphrase: this.net.passphrase,
        label,
      });
      const hostFn = (op as any).body.invokeHostFunctionOp.hostFunction as xdr.HostFunction;
      tx = build(Operation.invokeHostFunction({ func: hostFn, auth: signed }), new Account(account.accountId(), account.sequenceNumber()));
      sim = await patient(() => this.server.simulateTransaction(tx));
      if (rpc.Api.isSimulationError(sim)) throw this.simError(sim, label, target);
    }
    const fee = feeFor(BigInt(sim.minResourceFee), margin);
    // judged here and not earlier: before the signatures, a simulation prices each nonce for the longest time there is
    if (fee.resource > WORTH_ASKING) {
      const needs = fee.resource + 2n * BigInt(BASE_FEE);
      const has = await patient(() => spendable(this.server, source.publicKey()));
      if (has < needs) throw new ShortError(needs - has, fee.cost);
    }
    await opts.onCost?.(fee.cost);
    return this.send(payWith(source, tx, sim, Number(fee.resource)), label, target, t0, opts, p);
  }

  /** Send a fully built, signed tx once and follow it. A lost connection never leads to a second payment. */
  async send<T>(tx: Payable, label: string, target: string | undefined, t0: number, opts: SubmitOptions<T> = {}, p: Payment = { tries: 1 }): Promise<Submitted<T>> {
    while (p.sent || p.done) {
      const before = await this.earlier(p); // another try at the same payment was faster
      if (before) return before;
    }
    const read = (hash: string, ok: Landed): Submitted<T> => {
      const rv = ok.returnValue ?? xdr.ScVal.scvVoid();
      return { hash, ledger: ok.ledger, returnValue: (opts.decode ? opts.decode(rv) : rv) as T, latencyMs: Date.now() - t0, feeCharged: String((ok.resultXdr as any).feeCharged ?? "") };
    };
    const hashes = hashesOf(tx);
    const until = Number(("innerTransaction" in tx ? tx.innerTransaction : tx).timeBounds!.maxTime);
    this.beforeSend?.(hashes, until);
    p.sent = { hashes, until, read };
    const { got: res } = await sendOnce(this.server, tx, undefined, !this.beforeSend).catch((e) => {
      if (e instanceof SentError) throw this.unsure(e, label);
      if (p.sent?.hashes === hashes) p.sent = undefined;
      throw new JariError(`${label}: send refused (${/"(tx_?[a-z_]+)"/i.exec((e as Error).message)?.[1] ?? (e as Error).message})`, { stage: "send" });
    });
    if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      if (p.sent?.hashes === hashes) p.sent = undefined;
      throw this.chainError(res as rpc.Api.GetFailedTransactionResponse, label, target);
    }
    return (p.done = read(hashes[0], res as Landed));
  }
  private unsure = (e: SentError, label: string) => new JariError(`${label}: ${e.message} (${e.hash})`, { stage: "chain", hash: e.hash, unsure: true });

  /** A readable JariError from a failed simulation. */
  simError(sim: rpc.Api.SimulateTransactionErrorResponse, label: string, target?: string): JariError {
    return this.describe(rpc.inspectDiagnosticEvents(sim), sim.error, label, target, { stage: "simulation", ledger: sim.latestLedger });
  }

  chainError(res: rpc.Api.GetFailedTransactionResponse, label: string, target?: string): JariError {
    let events: rpc.DiagnosticEventInfo[] = [];
    try {
      events = rpc.inspectDiagnosticEvents(res);
    } catch {
      events = [];
    }
    const feeShort = isFeeShort(res.resultXdr);
    return this.describe(events, feeShort ? "the network's storage price rose while this was being sent, so nothing moved. Try again in a minute" : "transaction failed on chain", label, target, { stage: "chain", hash: res.txHash, ledger: res.ledger, ...(feeShort && { feeShort }) });
  }

  describe(
    events: rpc.DiagnosticEventInfo[],
    raw: string,
    label: string,
    target: string | undefined,
    extra: { stage: "simulation" | "chain"; hash?: string; ledger?: number; feeShort?: boolean },
  ): JariError {
    // The first error event names the contract the error started in.
    let contract: string | undefined;
    let code: number | undefined;
    for (const e of events) {
      const t = e.topics as unknown[];
      const err = t?.[1] as { type?: string; code?: number } | undefined;
      if (t?.[0] === "error" && err?.type === "contract" && typeof err.code === "number") {
        contract = e.contractId;
        code = err.code;
        break;
      }
    }
    if (code === undefined) {
      const m = /Error\(Contract, #(\d+)\)/.exec(raw);
      if (m) {
        code = Number(m[1]);
        contract = target;
      }
    }
    const kind = contract ? this.kinds.get(contract) : undefined;
    const name = kind && code !== undefined ? ERRORS[kind][code] : undefined;
    let msg: string;
    if (code !== undefined && name) msg = `${label}: ${kind}.${name} (Error(Contract, #${code}))`;
    else if (code !== undefined) msg = `${label}: Error(Contract, #${code}) from ${contract ?? "an unknown contract"} (not a Jari contract)`;
    else {
      const first = raw.split("\n")[0];
      msg = `${label}: ${first}`;
    }
    if (extra.hash) msg += ` [tx ${extra.hash}]`;
    return new JariError(msg, { contract, kind, code, name, raw, ...extra });
  }
}

function opOrFn(op: xdr.Operation): string {
  try {
    const hf: any = (op as any).body.invokeHostFunctionOp.hostFunction;
    if (hf.type === "hostFunctionTypeInvokeContract") return String(Buffer.from(hf.invokeContract.functionName.bytes ?? hf.invokeContract.functionName).toString());
  } catch {
    /* not a contract call */
  }
  return "transaction";
}

function opContract(op: xdr.Operation): string | undefined {
  try {
    const hf: any = (op as any).body.invokeHostFunctionOp.hostFunction;
    if (hf.type === "hostFunctionTypeInvokeContract") return Address.fromScAddress(hf.invokeContract.contractAddress).toString();
  } catch {
    /* not a contract call */
  }
  return undefined;
}

export interface RawSendResult {
  hash: string;
  ledger: number;
  successful: boolean;
  /** Decoded failure (from the tx's diagnostic events when RPC returns them). */
  error?: JariError;
}

/**
 * The source-account auth entry for `contract.fn(args)` invoked directly by
 * the tx source (what simulation returns for a call whose only signer is the
 * source). Needed when a tx is built without simulation.
 */
export function sourceAuthEntry(contract: string, fn: string, args: xdr.ScVal[]): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: [],
    }),
  });
}

/**
 * Send `contract.fn(args)` with Soroban data (footprint, resources, fee)
 * given by the caller instead of a simulation of this exact call. Used only
 * to put deliberately refused calls on chain as labelled failed transactions:
 * simulation refuses to produce a footprint for a call that fails.
 */
export async function sendUnsimulated(
  chain: Chain,
  source: Keypair,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  data: xdr.SorobanTransactionData,
  label: string,
): Promise<RawSendResult> {
  const account = await chain.server.getAccount(source.publicKey());
  const resourceFee = BigInt((data as any).resourceFee.toString());
  const op = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args })),
    auth: [sourceAuthEntry(contract, fn, args)],
  });
  const tx = new TransactionBuilder(account, { fee: (BigInt(BASE_FEE) + resourceFee).toString(), networkPassphrase: chain.net.passphrase })
    .addOperation(op)
    .setSorobanData(data)
    .setTimeout(120)
    .build();
  tx.sign(source);
  const sent = await chain.server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new JariError(`${label}: send refused (${(sent as any).errorResult?.result?.type ?? sent.status}); nothing reached the ledger`, { stage: "send", hash: sent.hash });
  }
  const res = await chain.server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
  if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, ledger: res.ledger, successful: true };
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new JariError(`${label}: not found after polling (${sent.hash})`, { hash: sent.hash });
  return { hash: sent.hash, ledger: res.ledger, successful: false, error: chain.chainError(res as rpc.Api.GetFailedTransactionResponse, label, contract) };
}
