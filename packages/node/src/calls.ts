/**
 * The calls of the owner's trading agents, for the people who rent them.
 *
 * An agent seals a call on Stellar first and hands it over here afterwards, with the coin, the direction and the salt
 * that open it. This program checks it against the seal on the ledger before it keeps it, so a renter never sees a call
 * that isn't committed yet, or one that says something else than the seal. Until a call is opened on chain, those three
 * and the reason are for renters only: they are never logged and never in an error.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { RECORD, type AgentRef, type CallMessage, type Coin, type SavedEvent, type SavedRecord } from "@jari/sdk";
import { Refused } from "./channels.js";
import { localDir, readJson, sha256, writeJson, writeSecret } from "./files.js";

/** null: the ledger has this call, sealed over exactly this. A string: what is wrong with it. Throws when the chain can't be read. */
export type CheckCall = (m: CallMessage) => Promise<string | null>;

const WHY_MAX = 200;
const hex64 = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const secs = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) > 0;
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

/** Only the fields a call has, each of the right kind. null = it isn't a call. */
export function readCall(x: any): CallMessage | null {
  const r = x?.record;
  const ok =
    x?.v === 1 &&
    typeof x.agent === "string" &&
    /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/.test(x.agent) &&
    typeof r?.contract === "string" &&
    StrKey.isValidContract(r.contract) &&
    typeof r.owner === "string" &&
    StrKey.isValidEd25519PublicKey(r.owner) &&
    count(r.n) &&
    count(x.index) &&
    RECORD.coins.includes(x.coin as Coin) &&
    typeof x.up === "boolean" &&
    hex64(x.salt) &&
    hex64(x.hash) &&
    hex64(x.commitTx) &&
    typeof x.size === "string" &&
    /^[1-9]\d{0,18}$/.test(x.size) &&
    [x.committedAt, x.startsAt, x.endsAt, x.openBy, x.ledger].every(secs) &&
    (x.why === null || typeof x.why === "string");
  if (!ok) return null;
  const why = x.why === null ? null : [...(x.why as string).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim()].slice(0, WHY_MAX).join("") || null;
  const { v, agent, index, coin, up, salt, hash, size, committedAt, startsAt, endsAt, openBy, commitTx, ledger } = x;
  return { v, agent, record: { contract: r.contract, owner: r.owner, n: r.n }, index, coin, up, salt, hash, size, committedAt, startsAt, endsAt, openBy, commitTx, ledger, why };
}

const refKey = (r: AgentRef) => `${r.contract}/${r.owner}/${r.n}`;
interface State {
  /** Which record on chain an agent's name stands for: set by its first call, and never changed. */
  agents: Record<string, AgentRef>;
  calls: Record<string, CallMessage>;
}

export class Calls {
  private readonly file: string;
  private readonly token: string;
  private readonly state: State;
  constructor(
    private readonly owner: string,
    private readonly check: CheckCall,
    dir = resolve(localDir(), "node"),
  ) {
    this.file = resolve(dir, "calls.json");
    this.state = { agents: {}, calls: {}, ...(readJson<State>(this.file) ?? {}) };
    // the traders run as this same user and read it from here; nobody else on this computer can
    const f = resolve(dir, "calls.token");
    if (!existsSync(f)) writeSecret(f, randomBytes(32).toString("hex"));
    this.token = readFileSync(f, "utf8").trim();
  }
  /** `authorization: Bearer <token>` */
  allowed(header: string | undefined): boolean {
    return timingSafeEqual(Buffer.from(sha256(header ?? "")), Buffer.from(sha256(`Bearer ${this.token}`)));
  }
  /** Keeps a call once the ledger confirms it. true: it is new. false: it was here already. */
  async take(x: unknown): Promise<boolean> {
    const m = readCall(x);
    if (!m) throw new Refused("bad_call", "That isn't a call.");
    if (m.record.owner !== this.owner) throw new Refused("not_yours", "That record belongs to another owner.", 403);
    if (this.has(m)) return false;
    let wrong: string | null;
    try {
      wrong = await this.check(m);
    } catch {
      throw new Refused("no_chain", "The chain can't be read now. Send it again.", 503);
    }
    if (wrong) throw new Refused("bad_call", `That call doesn't match the ledger: ${wrong}.`);
    // the same call may have arrived a second time while the ledger was being read
    if (this.has(m)) return false;
    this.state.agents[m.agent] = m.record;
    this.state.calls[`${refKey(m.record)}/${m.index}`] = m;
    writeJson(this.file, this.state);
    return true;
  }
  private has(m: CallMessage): boolean {
    const tied = this.state.agents[m.agent];
    const other = Object.entries(this.state.agents).find(([name, r]) => name !== m.agent && refKey(r) === refKey(m.record));
    if ((tied && refKey(tied) !== refKey(m.record)) || other) throw new Refused("bad_call", tied ? `${m.agent} has another record.` : `That record belongs to ${other![0]}.`);
    const had = this.state.calls[`${refKey(m.record)}/${m.index}`];
    if (had && had.hash !== m.hash) throw new Refused("bad_call", "Another call has that number.");
    return Boolean(had);
  }

  /**
   * For everyone: the events the agent has saved, which are all on the public ledger, and its reasons for the calls that
   * are open there. A reason comes out only after the event that opened its call.
   */
  saved(agent: string, dir = resolve(localDir(), "trader", agent)): SavedRecord {
    const events = readJson<SavedEvent[]>(resolve(dir, "events.json")) ?? [];
    const open = new Set(events.filter((e) => e.kind === "reveal").map((e) => Number((scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as unknown[])[0])));
    return { events, why: Object.fromEntries(this.of(agent).flatMap((m) => (open.has(m.index) && m.why ? [[m.index, m.why]] : []))) };
  }
  recordOf = (agent: string): AgentRef | null => this.state.agents[agent] ?? null;
  /** For renters only. Newest first. */
  of(agent: string): CallMessage[] {
    const r = this.state.agents[agent];
    if (!r) return [];
    const mine = `${refKey(r)}/`;
    return Object.entries(this.state.calls).filter(([k]) => k.startsWith(mine)).map(([, m]) => m).sort((a, b) => b.index - a.index);
  }
}
