/**
 * Every transaction of Jari's recorded runs (runs/*.json), with its name and the part of Jari it shows. `pnpm verify` looks each of
 * them up, and the page at /proof lists them: one list for both. No imports, so that a browser can use it too.
 */
export type JariPart = "Calls" | "Rentals" | "No gain, no rent" | "Splits" | "Staked jobs" | "Visits" | "Paid calls" | "Setup";
export interface JariTx {
  file: string;
  label: string;
  hash: string;
  part: JariPart;
}

const SPLIT: Record<string, string> = {
  start: "opened",
  fills: "is full, and the agent is rented",
  "for sale": "a place is for sale",
  bought: "the place is bought",
  "first vote": "one of two wants to cancel",
  "second vote": "both do, so it is cancelled",
  "one share": "one takes their share back",
  "other share": "the other takes theirs",
  "late, start": "opened, and nobody joins",
  "late, back": "it didn't fill, so all of it goes back",
};

/** What each of the contract's events means, by its name there. */
const COURT: Record<string, string> = {
  hire: "paid, and the price waits in the contract",
  take: "the agent takes it, with its own money behind it",
  deliver: "the answer",
  ask: "\"It didn't do what I asked\"",
  voter: "three voters are drawn",
  seal: "a sealed vote",
  open: "a vote is opened",
};
const COURT_END: Record<string, string> = {
  accepted: "accepted, and the agent is paid",
  late: "no answer in time: the price is back, with a part of the stake",
  notDone: "the vote says not done: the price is back, with a part of the stake",
  done: "the vote says done: the agent is paid, and the voters too",
};

export function jariRunTxs(file: string, d: any): JariTx[] {
  if (typeof d.kind !== "string" || !d.kind.startsWith("jari-")) return [];
  const out: JariTx[] = [];
  const add = (part: JariPart, label: string, hash?: string) => hash && out.push({ file, label, hash, part });
  if (d.kind === "jari-split")
    for (const t of d.txs) {
      const [, id, step] = /^split (\d+), (.+)$/.exec(t.label)!;
      add("Splits", `Split ${id}: ${SPLIT[step] ?? step}`, t.hash);
    }
  for (const x of d.kind === "jari-court" ? d.cases : [])
    for (const s of x.steps) add("Staked jobs", `Staked job ${x.job.id.slice(0, 6)}: ${s.what === "end" ? COURT_END[x.job.end] : COURT[s.what]}`, s.tx);
  const m = d.metered;
  const channel = m?.channel ?? d.channel;
  // the page counts calls from one
  const call = d.call && `${d.agent?.name ?? "A test agent of ours"}, call ${d.call.index + 1}`;
  const seat = d.seat && `Rental ${d.seat.sub}${d.agent ? `, ${d.agent.name}` : ""}`;
  add("Setup", "A new wallet buys test USDC", m?.usdcTx ?? (d.kind === "jari-rent" ? d.seat.usdcTx : undefined));
  add("Calls", `${call}: sealed before it starts`, d.call?.commitTx);
  add("Calls", `${call}: opened after it ends`, d.call?.openTx);
  add("Calls", `${call}: never opened, and a stranger posts the miss`, d.call?.missTx);
  for (const x of d.kind === "jari-stake" ? d.paid : []) add("Rentals", `Rental ${x.rental}: a call was missed, and the stake pays the hour back`, x.tx);
  if (d.kind === "jari-gain")
    d.rentals.forEach((r: any, i: number) => {
      const it = `No gain, no rent, ${d.agent.name}, ${d.from === "page" ? "rented on the page" : "rental"} ${i + 1}`;
      add("Setup", "A new wallet buys test USDC", r.usdc);
      add("No gain, no rent", `${it}: paid, and the rent waits in the contract`, r.rentTx);
      add("No gain, no rent", `${it}: ${r.settled?.earned ? "the calls made money, so the owner gets it" : "no gain, so the renter has it back"}`, r.settled?.tx);
    });
  for (const s of d.kind === "jari-one-call" ? d.sales : []) {
    add("Paid calls", `${call}: bought by another program, over x402${s.backTx ? ", and its line broke" : ""}`, s.tx);
    add("Paid calls", `${call}: that program never got it, so the money goes back`, s.backTx);
  }
  for (const p of d.kind === "jari-work" ? d.work.parts : []) {
    const it = `Work ${d.work.work_id}, ${p.agent_name}`;
    add("Visits", `${it}: a limit is set`, p.limit_tx);
    add("Visits", `${it}: paid for what it did, the rest goes back`, p.settle_tx);
  }
  if (d.kind === "jari-foreman") {
    add("Visits", "A goal for the Foreman: a limit is set", d.person.limit.transaction);
    for (const h of d.tree?.hires ?? []) {
      add("Visits", `The Foreman hires ${h.agent_name}: a limit is set`, h.limit_tx);
      add("Visits", `The Foreman pays ${h.agent_name} for what it wrote, the rest goes back`, h.settle_tx);
    }
    add("Visits", "The Foreman is paid for its answer, the rest goes back", d.person.back.transaction);
  }
  add("Visits", `Visit ${channel}: a limit is set`, m?.openTx ?? d.openTx);
  add("Visits", `Visit ${channel}: closed, the unused rest goes back`, m?.closed?.hash ?? d.closeTx);
  add("Rentals", `${seat}: paid`, d.seat?.subscribeTx);
  add("Rentals", `${seat}: cancelled, the rest goes back`, d.seat?.cancelTx);
  add("Rentals", `${seat}: the owner collects the first period`, d.seat?.claimTx);
  add("Visits", `Visit ${channel}: the owner is gone, and the wait begins`, d.closeStartTx);
  add("Visits", `Visit ${channel}: taken back alone`, d.finalizeTx);
  return out;
}
