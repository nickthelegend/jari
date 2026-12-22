/**
 * The keyless hire desk: a testnet wallet in this browser posts a job through
 * the referee contract, a worker hands in an answer, and `check` pays the
 * worker or refunds the wallet. Every step is a real transaction; a job can be
 * reopened from its number alone because all of it is read back from chain.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Keypair } from "@stellar/stellar-sdk";
import { RefereeWorker, TESTNET, WORKERS, ensureFunded, readEvents, tokenBalance, type Job, type RefAnswer, type RefTask, type Verdict, type WorkerId } from "@pumasi/sdk";
import { P, errText, forget } from "./chain";
import { api } from "./api";
import { localKey } from "./local";

export type HireWorker = WorkerId | "you";
export interface WorkerRow {
  id: WorkerId;
  address: string;
}
export interface WorkerPool {
  /** "server": the workers inside `pnpm start`. "page": no server answered, so this page runs them. */
  where: "server" | "page";
  list: WorkerRow[];
}

let poolP: Promise<WorkerPool> | null = null;
const pageEvents = new Set<(worker: WorkerId, reason: string) => void>();

async function serverWorkers(): Promise<WorkerRow[] | null> {
  try {
    const r = await api("/api/workers", { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const j = (await r.json()) as { referee: string; workers: { id: WorkerId; address: string; state: string }[] };
    const ready = j.workers.filter((w) => w.state === "ready");
    return j.referee === P.referee.id && ready.length === j.workers.length && ready.length ? ready.map((w) => ({ id: w.id, address: w.address })) : null;
  } catch {
    return null;
  }
}

/** The same two workers, run by this page with keys of its own. */
async function pageWorkers(): Promise<WorkerRow[]> {
  const ids = Object.keys(WORKERS) as WorkerId[];
  return Promise.all(
    ids.map(async (id) => {
      const key = localKey(id);
      await ensureFunded(P.chain, key.publicKey());
      const onEvent = (e: { type: string; reason?: string }) => {
        if (e.type === "cannot" || e.type === "error") pageEvents.forEach((f) => f(id, e.reason ?? ""));
      };
      void new RefereeWorker({ referee: P.referee, escrow: P.escrow, key, worker: id, onEvent, lookback: 700 }).run(new AbortController().signal);
      return { id, address: key.publicKey() };
    }),
  );
}

export function workerPool(): Promise<WorkerPool> {
  poolP ??= (async () => {
    // `pnpm start` funds its workers on first run; give them a moment before running our own
    for (let i = 0; i < 4; i++) {
      const s = await serverWorkers();
      if (s) return { where: "server" as const, list: s };
      if (i === 0 && !(await serverUp())) break;
      await new Promise((r) => setTimeout(r, 2500));
    }
    return { where: "page" as const, list: await pageWorkers() };
  })();
  poolP.catch(() => (poolP = null));
  return poolP;
}
async function serverUp() {
  try {
    return (await api("/api/workers", { signal: AbortSignal.timeout(2500) })).ok;
  } catch {
    return false;
  }
}

export type Phase = "draft" | "wallet" | "posting" | "working" | "yours" | "handing" | "answered" | "checking" | "done" | "expired";
export interface HireState {
  phase: Phase;
  job?: Job;
  task?: RefTask;
  answer?: RefAnswer;
  verdict?: Verdict;
  worker?: HireWorker | "other";
  txs: { post?: string; handIn?: string; check?: string };
  error?: string;
  /** What the network takes for the transaction being signed (stroops, simulated just before). */
  cost?: bigint;
  /** Said by a worker running in this page (a busy RPC, a dropped connection). */
  note?: string;
}

const XLM = TESTNET.xlm;
export const PAYS = [5, 25, 100] as const;

export function useWallet() {
  const key = useRef<Keypair>(null as unknown as Keypair);
  key.current ??= localKey("wallet");
  const address = key.current.publicKey();
  const [balance, setBalance] = useState<bigint | null>(null);
  const refresh = useCallback(async () => {
    try {
      setBalance(await tokenBalance(P.chain, XLM, address));
    } catch {
      setBalance(null); // not funded yet, or RPC is busy: the desk funds it when a job is posted
    }
  }, [address]);
  useEffect(() => void refresh(), [refresh]);
  return { key: key.current, address, balance, refresh };
}

const events = (names: string[], from: number) => readEvents(P.chain, [P.referee.id], from, { names });

export function useHire(wallet: ReturnType<typeof useWallet>, openJob: string | null, onJob: (id: string | null) => void) {
  const [st, setSt] = useState<HireState>({ phase: "draft", txs: {} });
  const run = useRef(0);
  const you = useRef<Keypair | null>(null);
  const from = useRef(0);

  const patch = useCallback((n: number, p: Partial<HireState> | ((s: HireState) => Partial<HireState>)) => {
    if (n === run.current) setSt((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) }));
  }, []);

  const whoIs = useCallback(async (provider: string): Promise<HireState["worker"]> => {
    if (provider === (you.current ??= localKey("you")).publicKey()) return "you";
    const pool = await workerPool().catch(() => null);
    return pool?.list.find((w) => w.address === provider)?.id ?? "other";
  }, []);

  /** Wait for the worker's hand-in, reading the contract once a second. */
  const watch = useCallback(
    async (n: number, id: bigint, deadline: bigint) => {
      for (let i = 0; run.current === n; i++) {
        try {
          const answer = await P.referee.answer(id);
          if (answer) {
            patch(n, { phase: "answered", answer, note: undefined });
            const ev = await events(["referee.handin"], from.current).catch(() => []);
            const hit = ev.find((e) => String(e.fields.id) === id.toString());
            if (hit) patch(n, (s) => ({ txs: { ...s.txs, handIn: hit.txHash } }));
            return;
          }
        } catch (e) {
          patch(n, { note: errText(e) });
        }
        if (Date.now() / 1000 > Number(deadline)) return patch(n, { phase: "expired" });
        await new Promise((r) => setTimeout(r, i < 90 ? 1000 : 4000));
      }
    },
    [patch],
  );

  const open = useCallback(
    async (idText: string) => {
      const n = ++run.current;
      const id = BigInt(idText);
      setSt({ phase: "working", txs: {} });
      try {
        const [job, task, answer, verdict] = await Promise.all([P.escrow.job(id), P.referee.task(id), P.referee.answer(id), P.referee.verdict(id)]);
        if (!task) throw new Error(`Job #${idText} was not posted through the referee; see /jobs/${idText}.`);
        // naming the worker can mean funding this page's own two, so the job is shown first and named after
        const worker = job.provider === (you.current ??= localKey("you")).publicKey() ? "you" : undefined;
        const phase: Phase = verdict ? "done" : answer ? "answered" : job.status !== "Open" ? "expired" : worker === "you" ? "yours" : "working";
        patch(n, { phase, job, task, answer: answer ?? undefined, verdict: verdict ?? undefined, worker });
        if (!worker) void whoIs(job.provider).then((w) => patch(n, { worker: w }));
        const latest = (await P.chain.server.getLatestLedger()).sequence;
        from.current = Math.max(1, latest - Math.min(100_000, Math.ceil((Date.now() / 1000 - Number(job.createdAt)) / 5) + 60));
        const ev = await events(["referee.post", "referee.handin", "referee.check"], from.current).catch(() => []);
        const of = (name: string) => ev.find((e) => e.name === name && String(e.fields.id) === idText)?.txHash;
        patch(n, { txs: { post: of("referee.post"), handIn: of("referee.handin"), check: of("referee.check") } });
        if (phase === "working") await watch(n, id, job.deadline);
      } catch (e) {
        patch(n, { phase: "draft", error: errText(e) });
      }
    },
    [patch, watch, whoIs],
  );

  // the address bar holds the job, so a reload picks it up where it was
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (openJob && openJob !== opened.current && /^\d+$/.test(openJob)) {
      opened.current = openJob;
      void open(openJob);
    }
  }, [openJob, open]);
  // leaving drops what is in flight; coming back (React mounts twice in development) opens the job again
  useEffect(
    () => () => {
      run.current++;
      opened.current = null;
    },
    [],
  );

  const post = useCallback(
    async (task: RefTask, worker: HireWorker, xlm: number) => {
      const n = ++run.current;
      setSt({ phase: "wallet", task, worker, txs: {} });
      try {
        const provider = (async () => {
          if (worker === "you") {
            const k = (you.current ??= localKey("you"));
            await ensureFunded(P.chain, k.publicKey());
            return k.publicKey();
          }
          return (await workerPool()).list.find((w) => w.id === worker)!.address;
        })();
        const [to] = await Promise.all([provider, ensureFunded(P.chain, wallet.address)]);
        void wallet.refresh();
        patch(n, { phase: "posting" });
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
        const r = await P.referee.post(wallet.key, { provider: to, token: XLM, amount: BigInt(xlm) * 10_000_000n, task, deadline }, { onCost: (cost) => patch(n, { cost }) });
        const id = r.returnValue;
        from.current = r.ledger;
        opened.current = id.toString();
        if (n === run.current) onJob(id.toString());
        forget("jobs", "jobs:tasks");
        const job = await P.escrow.job(id);
        patch(n, { cost: undefined, phase: worker === "you" ? "yours" : "working", job, txs: { post: r.hash } });
        void wallet.refresh();
        if (worker !== "you") await watch(n, id, job.deadline);
      } catch (e) {
        patch(n, { phase: "draft", error: errText(e) });
      }
    },
    [onJob, patch, wallet, watch],
  );

  /** You are the worker: hand in what you wrote. */
  const handIn = useCallback(
    async (job: Job, answer: RefAnswer) => {
      const n = run.current;
      patch(n, { phase: "handing", error: undefined, answer });
      try {
        const r = await P.referee.handIn((you.current ??= localKey("you")), job.id, 0, answer, { onCost: (cost) => patch(n, { cost }) });
        patch(n, (s) => ({ cost: undefined, phase: "answered", txs: { ...s.txs, handIn: r.hash } }));
      } catch (e) {
        patch(n, { phase: "yours", error: errText(e) });
      }
    },
    [patch],
  );

  /** Press the stamp: anyone may; here the buyer's wallet pays the fee. */
  const check = useCallback(
    async (job: Job) => {
      const n = run.current;
      patch(n, { phase: "checking", error: undefined });
      try {
        await ensureFunded(P.chain, wallet.address);
        const r = await P.referee.check(wallet.key, job.id, 0, { onCost: (cost) => patch(n, { cost }) });
        const after = await P.escrow.job(job.id);
        patch(n, (s) => ({ cost: undefined, phase: "done", verdict: r.returnValue, job: after, txs: { ...s.txs, check: r.hash } }));
        forget("jobs", "jobs:tasks", `job:${job.id}`, `receipt:${job.id}`);
        void wallet.refresh();
      } catch (e) {
        // somebody else may have pressed it first: the chain knows
        const v = await P.referee.verdict(job.id).catch(() => null);
        if (v) patch(n, { phase: "done", verdict: v, job: await P.escrow.job(job.id) });
        else patch(n, { phase: "answered", error: errText(e) });
      }
    },
    [patch, wallet],
  );

  /** Past the deadline with no answer: the escrow returns the money, whoever asks. */
  const refund = useCallback(
    async (job: Job) => {
      const n = run.current;
      patch(n, { error: undefined });
      try {
        await P.escrow.refundExpired(wallet.key, job.id, { onCost: (cost) => patch(n, { cost }) });
        patch(n, { cost: undefined, job: await P.escrow.job(job.id) });
        forget("jobs", "jobs:tasks", `job:${job.id}`, `receipt:${job.id}`);
        void wallet.refresh();
      } catch (e) {
        patch(n, { error: errText(e) });
      }
    },
    [patch, wallet],
  );

  const reset = useCallback(() => {
    run.current++;
    opened.current = null;
    onJob(null);
    setSt({ phase: "draft", txs: {} });
  }, [onJob]);

  useEffect(() => {
    const f = (_: WorkerId, reason: string) => setSt((s) => (s.phase === "working" ? { ...s, note: reason } : s));
    pageEvents.add(f);
    return () => void pageEvents.delete(f);
  }, []);

  return { st, post, handIn, check, reset, refund };
}
