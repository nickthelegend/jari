/**
 * The agent server API (packages/agent): health, Ava's chat over SSE and the owner
 * revoke route. VITE_PUMASI_API says where it is: an address (default http://localhost:8787, the port `pnpm agent`
 * listens on), "same-origin" when that server also serves this page, or "off" for a static copy with no server.
 * When it does not answer, everything that needs no key still works and Ava shows "Setup required".
 */
import { NAMES } from "./recorded";
import { useCallback, useEffect, useState } from "react";

const AT = (import.meta.env.VITE_PUMASI_API as string | undefined) || "http://localhost:8787";
/** Base address as shown to people and used for requests. */
export const API = AT === "same-origin" ? location.origin : AT === "off" ? "" : AT.replace(/\/$/, "");
/** One request to the agent server. A static copy has none, and says so without a network call. */
export const api = (path: string, init?: RequestInit) => (AT === "off" ? Promise.reject(new Error("this copy of the site runs without an agent server")) : fetch(`${API}${path}`, init));

export interface Health {
  ok: boolean;
  network: string;
  ledger: number;
  contracts: Record<string, string>;
  anthropic: string;
  owner?: string;
  ownerRoute?: string;
  keys: Record<string, string>;
  notLive: string[];
  minted?: boolean;
  agents?: Record<string, { address?: string; name: string }>;
  people?: Record<string, string>;
}
export type HealthState = { state: "checking" } | { state: "up"; health: Health } | { state: "down"; error: string };

let shared: Promise<HealthState> | null = null;
let sharedAt = 0;
async function fetchHealth(): Promise<HealthState> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await api("/api/health", { signal: ctl.signal });
    if (!r.ok) return { state: "down", error: `GET ${API}/api/health answered HTTP ${r.status}` };
    const health = (await r.json()) as Health;
    // a server that made its own identities tells us their names
    for (const [a, n] of Object.entries(health.people ?? {})) NAMES[a] ??= n;
    for (const x of Object.values(health.agents ?? {})) if (x.address) NAMES[x.address] ??= x.name;
    if (health.contracts?.budget) NAMES[health.contracts.budget] ??= "Ava's budget";
    return { state: "up", health };
  } catch (e) {
    const msg = (e as Error).name === "AbortError" ? "no answer within 4 s" : (e as Error).message;
    return { state: "down", error: `${API || "the agent server"} is not reachable (${msg})` };
  } finally {
    clearTimeout(t);
  }
}
export function useHealth(): HealthState & { recheck: () => void } {
  const [st, setSt] = useState<HealthState>({ state: "checking" });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    if (!shared || n > 0 || Date.now() - sharedAt > 20_000) {
      shared = fetchHealth();
      sharedAt = Date.now();
    }
    if (n > 0) setSt({ state: "checking" });
    shared.then((h) => live && setSt(h));
    return () => {
      live = false;
    };
  }, [n]);
  const recheck = useCallback(() => setN((x) => x + 1), []);
  return { ...st, recheck } as HealthState & { recheck: () => void };
}

export type ChatEvent =
  | { event: "session"; data: { sessionId: string; model: string } }
  | { event: "text"; data: { delta: string } }
  | { event: "tool_call"; data: { id: string; name: string; input: unknown } }
  | { event: "tool_result"; data: { id: string; name: string; ok: boolean; ms: number; result: any; error: string | null; code?: string; chain?: any } }
  | { event: "tx"; data: { label: string; hash: string; ledger: number; latencyMs?: number; by?: string; expect?: string; explorer?: string } }
  | { event: "error"; data: { error: string; code: string } }
  | { event: "done"; data: { sessionId: string; stopReason: string; steps: number; usage: { inputTokens: number; outputTokens: number } } };

/** POST /api/chat and parse the SSE stream; resolves when the server ends it. */
export async function streamChat(message: string, sessionId: string | undefined, on: (e: ChatEvent) => void, signal?: AbortSignal) {
  const r = await api("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, sessionId }), signal });
  if (!r.ok || !r.body) {
    const j: any = await r.json().catch(() => ({}));
    throw new Error(j.error ? `${j.error}${j.code ? ` (${j.code})` : ""}` : `HTTP ${r.status}`);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let ev = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) ev = line.slice(7).trim();
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (!data) continue;
      try {
        on({ event: ev, data: JSON.parse(data) } as ChatEvent);
      } catch {
        /* a partial or non-JSON frame: skip */
      }
    }
  }
}

/** Owner route: one revoke tx, signed by the server's owner key (this machine or owner token only). */
export async function ownerRevoke(budgetId: string) {
  const r = await api("/api/owner/revoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: budgetId }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${j.error ?? `HTTP ${r.status}`}${j.code ? ` (${j.code})` : ""}`);
  return j as { revoked: boolean; returned: string; channelsClosing: string[]; tx: { hash: string; ledger: number; latencyMs: number; explorer: string } };
}
