/** Reading runs/*.json: every recorded tx, every settle and every pair a settle touched. */
import { readdirSync } from "node:fs";
import { ROOT, readJson } from "./lib.ts";

export interface RecordedTx {
  file: string;
  label: string;
  hash: string;
  ledger: number;
  expect: "success" | "failed" | "absent";
  reason?: string;
}

export interface RecordedSettle {
  file: string;
  part: string;
  intentId: string;
  settleTx: string;
  intent: any;
  receipt: any;
  settledEvent: any;
  legs: { amountIn: string; pairs: string[] }[];
  quoteFile?: string;
  quoteSha?: string;
  quoteDest?: string;
}

export function runFiles(): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(`${ROOT}runs`).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return names.sort().map((f) => `${ROOT}runs/${f}`);
}

export function recordedTxs(): RecordedTx[] {
  const out: RecordedTx[] = [];
  for (const f of runFiles()) {
    const r = readJson(f);
    for (const t of r.txs ?? []) out.push({ file: f.slice(ROOT.length), ...t });
  }
  return out;
}

export function recordedSettles(): RecordedSettle[] {
  const out: RecordedSettle[] = [];
  for (const f of runFiles()) {
    const r = readJson(f);
    for (const part of ["partA", "partB"]) {
      const x = r[part];
      if (!x?.settleTx) continue;
      out.push({
        file: f.slice(ROOT.length),
        part,
        intentId: x.intentId,
        settleTx: x.settleTx,
        intent: x.intent,
        receipt: x.receipt,
        settledEvent: x.settledEvent,
        legs: x.legs,
        quoteFile: x.horizonQuote?.file,
        quoteSha: x.horizonQuote?.sha256,
        quoteDest: x.horizonQuote?.destAmount,
      });
    }
  }
  return out;
}

/** Every pair named in a recorded settle, successful or refused. */
export function recordedPairs(): string[] {
  const pairs = new Set<string>();
  for (const f of runFiles()) {
    const r = readJson(f);
    for (const part of ["partA", "partB"]) {
      for (const l of r[part]?.legs ?? []) for (const p of l.pairs) pairs.add(p);
      for (const ref of r[part]?.refusals ?? []) for (const l of ref.legs ?? []) for (const p of l.pairs) pairs.add(p);
    }
  }
  return [...pairs].sort();
}
