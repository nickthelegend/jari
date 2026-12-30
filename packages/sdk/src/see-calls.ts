/** A renter's side of a trading agent: its saved record, and its sealed calls, checked against what is on chain. */
import type { Keypair } from "@stellar/stellar-sdk";
import { call } from "./ask.js";
import { RECORD, sealOf, type AgentRef, type CallMessage, type SealedCall } from "./record.js";
import { SEE_CALLS, signQuestion, type NodeInfo, type RentWith, type RentedCalls, type SavedRecord } from "./seat.js";

const at = (url: string) => url.replace(/\/$/, "");
/** The events its owner's server keeps for longer than the public ones, and the reasons for calls that are open. Nothing in it has to be believed: readCalls folds it to the hash on chain. */
export const savedRecord = (url: string, agent: string) => call<SavedRecord>(`${at(url)}/record/${encodeURIComponent(agent)}`, undefined, 8000);

/** `key` signs for what was paid: the holder's of a subscription, that of one of the people who split it, the renter's, or the buyer's of one call. */
export function seeCalls(o: { url: string; info: Pick<NodeInfo, "owner" | "market">; agent: string; key: Keypair } & RentWith): Promise<RentedCalls> {
  const pay: RentWith = "gain" in o ? { gain: { who: o.gain.who, k: o.gain.k } } : "one" in o ? { one: { who: o.one.who, call: o.one.call } } : { sub: o.sub };
  const nonce = Date.now();
  const sig = signQuestion(o.key, { market: o.info.market, owner: o.info.owner, agent: o.agent, pay, nonce, text: SEE_CALLS });
  return call<RentedCalls>(`${at(o.url)}/calls/open`, { agent: o.agent, pay, nonce, sig });
}
/** Again, with the key from the first time. */
export const newCalls = (url: string, key: string) => call<RentedCalls>(`${at(url)}/calls/new`, { key });

/** Is this what the agent sealed? The coin, the direction and the salt have to give the hash that is on chain. */
export function matchesSeal(m: CallMessage, ref: AgentRef, on: Pick<SealedCall, "index" | "seal">): boolean {
  try {
    return on.index === m.index && (RECORD.coins as readonly string[]).includes(m.coin) && sealOf({ ...ref, index: m.index, coin: m.coin, up: m.up, salt: m.salt }) === on.seal;
  } catch {
    return false;
  }
}
