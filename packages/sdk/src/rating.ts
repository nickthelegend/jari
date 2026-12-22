/**
 * What people say about an agent. A rating is a data entry on the rater's own Stellar account, named after their
 * subscription, so nobody else can write it and there is one for each. It counts only if the market contract has paid
 * the agent's owner for a period of that subscription, which needs an answer in it.
 *
 * What this can't stop: an owner who subscribes to their own agent from another wallet. The page shows who rated.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import { readNotes, writeNote } from "./note.js";
import type { Chain } from "./tx.js";
import type { Sub } from "./types.js";

/** A data entry holds 64 bytes: the stars, a space, and the words. */
export const RATING_BYTES = 62;
export interface Rating {
  sub: bigint;
  by: string;
  stars: number;
  words: string;
}
export const ratingName = (sub: bigint | number | string) => `jari-rating-${sub}`;
export const mayRate = (s: Pick<Sub, "subscriber" | "provider" | "claimed">) => s.subscriber !== s.provider && Object.keys(s.claimed).length > 0;

const plain = (s: string) => s.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
export const ratingRoom = (words: string) => RATING_BYTES - Buffer.byteLength(plain(words));
export function ratingValue(stars: number, words: string): Buffer {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new Error("A rating is one to five stars.");
  const w = plain(words);
  if (Buffer.byteLength(w) > RATING_BYTES) throw new Error(`Those words are ${-ratingRoom(w)} bytes too long.`);
  return Buffer.from(w ? `${stars} ${w}` : `${stars}`);
}
/** null = not a rating. Anybody can write anything on their own account, so the words are cleaned again here. */
export function parseRating(b: Buffer): Pick<Rating, "stars" | "words"> | null {
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
  const m = /^([1-5])(?: (.*))?$/su.exec(s);
  return m ? { stars: Number(m[1]), words: plain(m[2] ?? "") } : null;
}
/** The ratings for these subscriptions, newest subscription first. */
export async function ratings(chain: Chain, subs: Sub[]): Promise<Rating[]> {
  const ok = subs.filter(mayRate).sort((a, b) => Number(b.id - a.id));
  if (!ok.length) return [];
  const got = await readNotes(chain, ok.map((s) => ({ address: s.subscriber, name: ratingName(s.id) })));
  return ok.flatMap((s, i) => {
    const r = got[i] && parseRating(got[i]!);
    return r ? [{ sub: s.id, by: s.subscriber, ...r }] : [];
  });
}
/** Writing it again replaces it. */
export const rate = (chain: Chain, by: Keypair, sub: bigint, stars: number, words: string) => writeNote(chain, by, ratingName(sub), ratingValue(stars, words));
