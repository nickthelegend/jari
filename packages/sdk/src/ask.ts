/**
 * Asks an agent and pays for the words as they arrive. The same code runs in the page, in the tests and for other agents.
 * It never signs for a word it hasn't received, whatever the server says is owed.
 */
import { hash, type Keypair } from "@stellar/stellar-sdk";
import { signCommitment } from "./commitment.js";
import { signReceipt, signUnused, signedReceipt, textsHash } from "./jobs.js";
import { ranText, type Exit } from "./runs.js";
import { Meter, signQuestion, type AnswerEvent, type AnswerReceipt, type NodeInfo, type PayWith } from "./seat.js";

export interface Commitment {
  channel: string;
  calls: number;
  cumulative: string;
  sig: string;
}
export type Payer =
  | {
      /** An open channel to the agent's owner, and what has been signed on it so far. */
      channel: string;
      commitKey: Keypair;
      unitPrice: bigint;
      calls: number;
    }
  | { sub: string; key: Keypair };

export function commit(p: Extract<Payer, { channel: string }>, market: string, calls: number): Commitment {
  const cumulative = BigInt(calls) * p.unitPrice;
  return { channel: p.channel, calls, cumulative: String(cumulative), sig: Buffer.from(signCommitment(p.commitKey, market, BigInt(p.channel), cumulative, calls)).toString("hex") };
}

/** A refusal the server explained. */
export class AskError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(url: string, body?: unknown, ms = 20_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(ms) });
  } catch (e) {
    throw new AskError("unreachable", (e as Error).name === "TimeoutError" ? "The agent's computer didn't answer in time." : "The agent's computer can't be reached. It may be off.");
  }
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok) throw new AskError(data?.code ?? `http_${res.status}`, data?.error ?? `The agent's computer answered HTTP ${res.status}.`);
  return data as T;
}
export const nodeInfo = (url: string, ms = 4000) => call<NodeInfo>(`${url.replace(/\/$/, "")}/agents`, undefined, ms);

export interface Asking {
  /** Ends the answer now. Words that arrive after this are neither shown nor paid for. */
  stop: () => void;
  /** The server's receipt, and the last signature given. `agreed`: the receipt is right, and both sides have signed it. */
  done: Promise<{ receipt: AnswerReceipt; text: string; signed: Commitment | null; agreed: boolean }>;
}

export function ask(o: {
  url: string;
  info: Pick<NodeInfo, "owner" | "market">;
  agent: string;
  text: string;
  payer: Payer;
  /** Units signed for, each time it goes up. Save it: it is the state of the channel. */
  onSigned?: (c: Commitment) => void;
  /** A closed browser page cannot sign or post further commitments. */
  signal?: AbortSignal;
  onEvent?: (e: AnswerEvent) => void;
  /** How the question is sent. A program on Node 26 has to give one that uses a connection of its own, or its payments wait for the end of the answer. */
  send?: typeof fetch;
  /** The agent runs programs (its card has `runs`): a unit is a second, and its output costs nothing. */
  bySecond?: boolean;
}): Asking {
  const url = o.url.replace(/\/$/, "");
  const { payer } = o;
  const metered = "channel" in payer ? payer : null;
  const pay: PayWith = metered ? { channel: metered.channel } : { sub: (payer as { sub: string }).sub };
  const nonce = Date.now();
  const key = metered ? metered.commitKey : (payer as { key: Keypair }).key;
  const base = metered?.calls ?? 0;
  const meter = new Meter();
  const cut = new AbortController();
  o.signal?.throwIfAborted();
  o.signal?.addEventListener("abort", () => cut.abort(), { once: true });
  let signed = metered ? commit(metered, o.info.market, base) : null;
  let job: string | null = null;
  let had: number | null = null;
  let posting: Promise<void> | null = null;
  let payFailed: Error | null = null;
  // a program is paid by the second. The owner's side tells when one begins, and this side's own clock has to agree
  let seconds: number | null = o.bySecond ? 0 : null;
  let began = 0;
  let exit: Exit | null = null;
  const soFar = () => seconds ?? meter.soFar;

  /** Signs for `calls` units and sends it; while one is on its way, only the newest waits. */
  const payFor = (calls: number): Promise<void> => {
    if (o.signal?.aborted) return Promise.resolve();
    if (!metered || calls <= signed!.calls) return posting ?? Promise.resolve();
    signed = commit(metered, o.info.market, calls);
    o.onSigned?.(signed);
    posting ??= (async () => {
      let sent = -1;
      while (signed!.calls !== sent) {
        const c = signed!;
        o.signal?.throwIfAborted();
        await call(`${url}/pay`, c);
        sent = c.calls;
      }
    })()
      .catch((e) => void (payFailed = e as Error))
      .finally(() => (posting = null));
    return posting;
  };

  const stop = () => {
    if (had !== null) return;
    had = soFar();
    if (!job) return cut.abort();
    void call(`${url}/stop`, { job, units: had }).catch(() => cut.abort());
    // a server that ignores Stop is cut off
    setTimeout(() => cut.abort(), 12_000);
  };

  const run = async () => {
    const question = { market: o.info.market, owner: o.info.owner, agent: o.agent, pay, nonce, text: o.text };
    let res: Response;
    try {
      res = await (o.send ?? fetch)(`${url}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent: o.agent, text: o.text, pay, nonce, sig: signQuestion(key, question), ...(signed ? { signed } : {}) }),
        signal: cut.signal,
      });
    } catch {
      throw new AskError(cut.signal.aborted ? "stopped" : "unreachable", cut.signal.aborted ? "Stopped before it began." : "The agent's computer can't be reached. It may be off.");
    }
    if (!res.ok || !res.body) {
      const b = (await res.json().catch(() => null)) as any;
      throw new AskError(b?.code ?? `http_${res.status}`, b?.error ?? `The agent's computer answered HTTP ${res.status}.`);
    }
    let failed: AskError | null = null;
    let receipt: AnswerReceipt | null = null;
    const on = (e: AnswerEvent) => {
      if (e.type === "start") job = e.job;
      if (had !== null && (e.type === "text" || e.type === "part" || e.type === "tool" || e.type === "second")) return;
      if (e.type === "part") meter.part();
      if (e.type === "text") {
        meter.add(e.delta);
        if (seconds === null) void payFor(base + meter.soFar);
      }
      if (e.type === "second" && seconds !== null) {
        began ||= Date.now();
        seconds = Math.max(seconds, Math.min(e.n, Math.floor((Date.now() - began) / 1000 + 0.9) + 1));
        void payFor(base + seconds);
      }
      if (e.type === "exit" && seconds !== null) exit = { code: e.code, secs: e.secs, ...(e.killed ? { killed: e.killed } : {}) };
      if (e.type === "owed") void payFor(Math.min(e.units, base + (had ?? seconds ?? meter.finished)));
      if (e.type === "error") failed = new AskError(e.code, e.message);
      if (e.type === "done") receipt = e.receipt;
      o.onEvent?.(e);
    };
    const reader = res.body.getReader();
    const text = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += text.decode(value, { stream: true });
        for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (line.startsWith("data: ")) on(JSON.parse(line.slice(6)) as AnswerEvent);
        }
      }
    } catch (e) {
      if (!receipt) throw new AskError("cut", had !== null ? "Stopped. The agent's computer didn't confirm it." : "The connection to the agent broke. You paid only for what arrived.");
    }
    if (failed) throw failed;
    if (!receipt) throw payFailed ?? new AskError("cut", "The answer ended without a receipt. You paid only for what arrived.");
    return { receipt, text: meter.text, signed, agreed: await agree(receipt) };
  };

  /** The payer's own signature under the receipt, if it says what happened: these texts, this much money, this agent. */
  const agree = async (r: AnswerReceipt): Promise<boolean> => {
    const s = r.signed;
    if (!s || !r.blind) return false;
    const sha = (t: string) => Buffer.from(hash(Buffer.from(t, "utf8"))).toString("hex");
    const right = s.owner === o.info.owner && s.agent === o.agent && s.job === r.job && JSON.stringify(s.pay) === JSON.stringify(pay) && s.texts === textsHash(r.blind, sha(o.text), sha(exit ? ranText(meter.text, exit) : meter.text)) && s.total === (signed?.cumulative ?? "0");
    if (!right || !signedReceipt(s.owner, o.info.market, s, s.sig)) return false;
    return call(`${url}/jobs/seen`, { agent: s.agent, job: s.job, by: key.publicKey(), sig: signReceipt(key, o.info.market, s) }, 5000).then(() => true, () => false);
  };
  return { stop, done: run() };
}

/**
 * Asks the owner to settle: they get what was signed, the rest comes back in the same transaction. If nothing was ever asked
 * on it, give `never`: then it doesn't count as a job the agent left unanswered.
 */
export const closeChannel = (url: string, signed: Commitment, never?: { commitKey: Keypair; market: string }) =>
  call<{ hash: string; paid: string; back: string }>(`${url.replace(/\/$/, "")}/close`, { ...signed, ...(never ? { unused: signUnused(never.commitKey, never.market, signed.channel).sig } : {}) }, 90_000);
