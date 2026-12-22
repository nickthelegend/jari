/** Passes sealed calls to the owner's server on the same computer, which gives them to the renters. */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CallMessage } from "@jari/sdk";
import type { Store } from "./store.js";

/**
 * "taken": it has it. "refused": it says the message is wrong, so sending it again is no use. "later": it is off, busy,
 * or can't read the chain.
 */
export type Answer = { is: "taken" } | { is: "refused"; why: string } | { is: "later"; why: string };

/** Where the owner's server takes calls: it writes its port to node/port at every start. */
export function callsUrl(dir: string): string {
  const f = resolve(dir, "node/port");
  return process.env.JARI_CALLS_URL ?? `http://127.0.0.1:${process.env.JARI_NODE_PORT ?? (existsSync(f) ? readFileSync(f, "utf8").trim() : 8790)}/calls`;
}

/** `dir` is the data folder: the server writes its token to node/calls.token when it first starts. */
export async function post(m: CallMessage, dir: string, url: string): Promise<Answer> {
  const token = resolve(dir, "node/calls.token");
  if (!existsSync(token)) return { is: "later", why: "the owner's server hasn't been started yet" };
  try {
    // a sealed call and the token are for the owner's server only, and any program can listen on a port
    const who = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(8_000) }).then((r) => r.json() as Promise<{ owner?: string }>, () => null);
    if (!who) return { is: "later", why: "the owner's server doesn't answer" };
    if (who.owner !== m.record.owner) return { is: "later", why: `${new URL(url).host} isn't this owner's server` };
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${readFileSync(token, "utf8").trim()}` },
      body: JSON.stringify(m),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 200) return { is: "taken" };
    const why = `HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
    return r.status === 400 ? { is: "refused", why } : { is: "later", why };
  } catch {
    return { is: "later", why: "the owner's server doesn't answer" };
  }
}

/** Offer everything that waits, oldest first. This runs beside the agent's own steps and never holds one up. */
export async function tell(store: Store, send: (m: CallMessage) => Promise<Answer>, say: (text: string) => void): Promise<Answer | null> {
  let a: Answer | null = null;
  for (const m of store.outbox().waiting) {
    a = await send(m);
    if (a.is === "later") return a;
    say(a.is === "taken" ? `the renters have call ${m.index}` : `the owner's server refused call ${m.index}: ${a.why}`);
    // read again: a step may have added a call in the meantime
    const o = store.outbox();
    store.saveOutbox({ ...o, waiting: o.waiting.filter((x) => x.index !== m.index) });
  }
  return a;
}
