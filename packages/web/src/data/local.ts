/**
 * Testnet keys made in this browser and kept in its localStorage, so nobody has
 * to install a wallet to try Pumasi. They hold Friendbot money only.
 */
import { Keypair } from "@stellar/stellar-sdk";

const memory = new Map<string, string>();
export const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return memory.get(k) ?? null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      memory.set(k, v); // storage is off in this browser: the key lives as long as the page
    }
  },
};

export type LocalName = "wallet" | "you" | "quill" | "smudge" | "solver";
/** The browser's own testnet key for a role; made on first use. */
export function localKey(name: LocalName): Keypair {
  const k = `pumasi.testnet.${name}`;
  const saved = store.get(k);
  if (saved)
    try {
      return Keypair.fromSecret(saved);
    } catch {
      /* damaged entry: make a new key */
    }
  const kp = Keypair.random();
  store.set(k, kp.secret());
  return kp;
}
