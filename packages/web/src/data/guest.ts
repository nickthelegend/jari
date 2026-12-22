/**
 * "Run a solver" from the browser: this page's own testnet wallets post a small
 * trade and register, bid on and settle it. The run itself is `runGuestSolver`
 * from the solver SDK, the same code `pnpm solver:try` uses.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { runGuestSolver, type GuestResult, type GuestStep, type GuestUpdate } from "@pumasi/solver-sdk";
import { P, errText, forget } from "./chain";
import { localKey } from "./local";

/** Our own test runs say so on chain; anyone else's run is registered as an outside solver. */
export const TEAM_RUN = import.meta.env.VITE_PUMASI_TEAM_RUN === "1";
export const STEPS: GuestStep[] = ["wallets", "register", "post", "route", "bid", "window", "settle"];

export interface GuestState {
  phase: "idle" | "running" | "done" | "error";
  started: Set<GuestStep>;
  done: Partial<Record<GuestStep, GuestUpdate>>;
  result?: GuestResult;
  error?: string;
  /** Network cost of every transaction signed so far, simulated just before each (stroops). */
  cost: bigint;
  /** Seconds since the button was pressed; stops at the settle. */
  secs: number;
}
const idle = (): GuestState => ({ phase: "idle", started: new Set(), done: {}, cost: 0n, secs: 0 });

export const guestName = (address: string) => `Guest ${address.slice(-4)}`;

export function useGuestSolver() {
  const [st, setSt] = useState<GuestState>(idle);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const solver = useRef(localKey("solver"));

  const run = useCallback(async () => {
    setSt({ ...idle(), phase: "running" });
    const t0 = Date.now();
    const clock = setInterval(() => alive.current && setSt((s) => ({ ...s, secs: Math.floor((Date.now() - t0) / 1000) })), 250);
    const put = (f: (s: GuestState) => GuestState) => alive.current && setSt(f);
    try {
      const result = await runGuestSolver({
        p: P,
        trader: localKey("wallet"),
        solver: solver.current,
        name: guestName(solver.current.publicKey()),
        runByTeam: TEAM_RUN,
        onCost: (_, c) => put((s) => ({ ...s, cost: s.cost + c })),
        onUpdate: (u) => put((s) => (u.state === "start" ? { ...s, started: new Set([...s.started, u.step]) } : { ...s, done: { ...s.done, [u.step]: u } })),
      });
      forget("intents", "agents:1", `intent:${result.intent}`);
      put((s) => ({ ...s, phase: "done", result }));
    } catch (e) {
      put((s) => ({ ...s, phase: "error", error: errText(e) }));
    } finally {
      clearInterval(clock);
    }
  }, []);
  return { st, run, address: solver.current.publicKey() };
}
