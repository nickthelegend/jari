/**
 * Every recorded Jari run, checked again without a key (part of pnpm verify; alone: pnpm verify:jari).
 *
 * Paid by the word: the answer saved in the run hashes to its receipt, its words add up to the price on the receipt, the
 * person's last signature is valid for the channel's key and for exactly that amount, and the contract paid out that
 * much and returned the rest. Seats: the contract has the subscription, what came back and what was claimed. Taken back
 * alone: the contract paid only after the full wait. /jari: the payer is a budget contract, and it can only open limits.
 * A split: every USDC that moved, the place that changed hands, and what the contract says came back.
 * A trading agent rented: what the renter saw gives the hash that was sealed before, and the order of times is right.
 * A call nobody opened: a stranger posted it once the time was over, and the contract took its whole size.
 * A stake: the same, and each renter got the hour back out of the owner's money.
 * Jobs with a stake: the words that were judged hash to what the contract holds, the three voters are the ones that drand's public
 * number gives, two of three decided, and every USDC went where the contract's rules send it.
 * One work for several agents: each part's channel says what was paid and what came back, together never over the limit.
 * A goal for the Foreman: the person paid it, it paid each agent out of its own budget contract, and never more than its limit.
 * One call over x402: paid to the owner while it was sealed and not over, and what wasn't delivered came back after its end.
 */
import { pathToFileURL } from "node:url";
import { BudgetClient, DRAND, Meter, backBy, countWords, courtTerms, drandShort, drandTime, drawOrder, fromUnits, horizonTx, readAgent, recallCalls, sealOf, sha256Hex, textHash, toUnits, unitsFinished, verifyCommitment } from "../packages/sdk/src/index.ts";
import { jariRunTxs } from "./jari-txs.ts";
import { ROOT, copyOf, jari, readJson } from "./lib.ts";
import { movedIn } from "./record-split.ts";
import { verifyRules } from "./verify-rules.ts";
import { runFiles, type RecordedTx } from "./runs.ts";

const runs = () => runFiles().map((f) => ({ file: f.slice(ROOT.length), d: readJson(f) })).filter(({ d }) => typeof d.kind === "string" && d.kind.startsWith("jari-"));

/** In which ledger each of them is: the runs themselves don't say. `pnpm verify` compares it with Horizon. */
const LEDGERS: Record<string, number> = readJson(`${ROOT}runs/ledgers/jari.json`);
export const jariTxs = (): RecordedTx[] => runs().flatMap(({ file, d }) => jariRunTxs(file, d)).map(({ file, label, hash }) => ({ file, label, hash, ledger: LEDGERS[hash] ?? 0, expect: "success" }));

/** The answer put together again from the events that carried it, the way the page and the server both count it. */
function said(a: any): string {
  if (typeof a.answer === "string") return a.answer;
  const m = new Meter();
  for (const [, e] of a.events as [number, any][]) {
    if (e.type === "part") m.part();
    if (e.type === "text") m.add(e.delta);
  }
  return m.text;
}

export async function verifyJari(check: (ok: boolean, what: string) => void) {
  const p = jari();
  const usd = (v: bigint | string) => fromUnits(BigInt(v));
  for (const { file, d } of runs()) {
    if (d.kind === "jari-rules") await verifyRules(p,d,(ok,msg) => check(ok,`${file} ${msg}`));
    if (d.metered) {
      const m = d.metered;
      const ch = await p.market.channel(BigInt(m.channel));
      const text = said(m);
      check(sha256Hex(text) === m.receipt.answerHash && countWords(text) === m.receipt.words, `${file} channel ${m.channel}: the saved answer hashes to its receipt, ${m.receipt.words} words`);
      const calls = m.signed.calls as number;
      check(calls <= unitsFinished(text) + 1 && BigInt(m.receipt.total) === BigInt(calls) * ch.pricePerCall, `${file} channel ${m.channel}: ${calls} tens of words x ${usd(ch.pricePerCall)} = ${usd(m.receipt.total)} USDC`);
      check(verifyCommitment(ch.commitKey, d.market, ch.id, BigInt(m.signed.cumulative), calls, Buffer.from(m.signed.sig, "hex")), `${file} channel ${m.channel}: the person signed for exactly ${usd(m.signed.cumulative)} USDC`);
      check(
        ch.status === "Closed" && ch.payer === d.payer && ch.payee === d.owner && ch.settled === BigInt(m.signed.cumulative) && ch.refunded === ch.deposit - ch.settled && String(ch.settled) === m.closed.paid && String(ch.refunded) === m.closed.back,
        `${file} channel ${m.channel} on chain: ${usd(ch.settled)} paid, ${usd(ch.refunded)} of ${usd(ch.deposit)} USDC back`,
      );
    }
    if (d.seat) {
      const s = await p.market.sub(BigInt(d.seat.sub));
      check(s.subscriber === d.payer && s.provider === d.owner && String(s.plan) === d.seat.plan && String(s.pricePerPeriod) === d.seat.pricePerPeriod, `${file} subscription ${s.id}: plan ${s.plan}, ${usd(s.pricePerPeriod)} USDC a period`);
      if (d.seat.cancelTx) check(s.status === "Cancelled" && String(s.refunded) === d.seat.back && s.refunded === s.paid - s.pricePerPeriod * BigInt(s.periods), `${file} subscription ${s.id}: cancelled, ${usd(s.refunded)} of ${usd(s.paid)} USDC back`);
      if (d.seat.claimTx) {
        const tx = await horizonTx(d.seat.claimTx);
        const over = Number(s.start) + Number(s.periodSecs);
        check(!!s.claimed[0] && !!tx && Date.parse(tx.created_at) / 1000 >= over, `${file} subscription ${s.id}: the owner claimed the first period after it was over (${new Date(over * 1000).toISOString()})`);
      }
    }
    if (d.kind === "jari-rent") {
      const { call: m, record } = d;
      const [sealed, opened, s] = await Promise.all([horizonTx(m.commitTx), horizonTx(m.openTx), p.market.sub(BigInt(d.seat.sub))]);
      const when = (tx: any) => (tx ? Date.parse(tx.created_at) : Number.NaN);
      check(sealOf({ ...record, index: m.index, coin: m.coin, up: m.up, salt: m.salt }) === m.seal, `${file} call ${m.index}: ${m.coin} ${m.up ? "up" : "down"} and its salt give the hash that was sealed`);
      check(when(sealed) < Date.parse(m.seenAt) && Date.parse(m.seenAt) < Date.parse(m.endsAt) && Date.parse(m.endsAt) <= when(opened), `${file} call ${m.index}: sealed, then seen by the renter, then over, then opened`);
      check(!!s.claimed[0], `${file} subscription ${s.id}: the owner was paid for the hour`);
    }
    if (d.kind === "jari-miss") {
      const { call: m, record } = d;
      const [sealed, posted, now] = await Promise.all([horizonTx(m.commitTx), horizonTx(m.missTx), readAgent(p.chain, record)]);
      const when = (tx: any) => (tx ? Date.parse(tx.created_at) : Number.NaN);
      check(when(sealed) < Date.parse(m.startsAt) && when(posted) > Date.parse(m.openBy) && Date.parse(m.openBy) - Date.parse(m.endsAt) === 3 * 3600_000, `${file} call ${m.index}: sealed before it started, and posted after the three hours to open it`);
      check((posted as any)?.source_account === d.stranger && d.stranger !== record.owner, `${file} call ${m.index}: a wallet that isn't the owner's posted it`);
      check(now?.missed === 1 && now.account === BigInt(d.account) && 100_000_000_000n - now.account === BigInt(m.size), `${file} call ${m.index}: it lost its whole size, ${usd(m.size)} of 10,000`);
    }
    if (d.kind === "jari-stake") {
      const { call: m, record } = d;
      const [sealed, posted, now] = await Promise.all([horizonTx(m.commitTx), horizonTx(m.missTx), p.bond!.agent(record)]);
      const when = (tx: any) => (tx ? Date.parse(tx.created_at) : Number.NaN);
      check(when(sealed) < Date.parse(m.startsAt) && when(posted) > Date.parse(m.openBy) && Date.parse(m.openBy) - Date.parse(m.endsAt) === 3 * 3600_000, `${file} call ${m.index}: sealed before it started, and posted after the three hours to open it`);
      for (const x of d.paid) {
        const [tx, moved, s, still] = await Promise.all([horizonTx(x.tx), movedIn(x.tx), p.market.sub(BigInt(x.rental)), p.bond!.rentals([BigInt(x.rental)])]);
        const mine = moved.find((t) => t.who === x.renter);
        check(BigInt(x.usdc) === s.pricePerPeriod && s.subscriber === x.renter && !!mine && toUnits(mine.usdc) === s.pricePerPeriod, `${file} rental ${x.rental}: its renter got the price of one hour, ${usd(x.usdc)} USDC`);
        check((tx as any)?.source_account === d.stranger && d.stranger !== record.owner && still[0] === null, `${file} rental ${x.rental}: a wallet that isn't the owner's asked for it, and it can't be asked for again`);
      }
      check(now?.missed.length === 1 && now.held === 0n && String(now.stake) === d.stake.after && BigInt(d.stake.before) - BigInt(d.stake.after) === d.paid.reduce((n: bigint, x: any) => n + BigInt(x.usdc), 0n), `${file}: that money came out of the owner's stake`);
    }
    if (d.kind === "jari-one-call") {
      const { call: m, record } = d;
      const c = (await recallCalls(p.chain, record)).calls.find((x) => x.index === m.index);
      check(!!c && c.seal === m.seal && c.commitTx === m.commitTx && c.endsAt * 1000 === Date.parse(m.endsAt), `${file} call ${m.index}: it is in the agent's record, with that seal and that end`);
      const sealed = Date.parse((await horizonTx(m.commitTx))?.created_at ?? "");
      /** Exactly the price, from one to the other, and nothing else. */
      const went = async (tx: string, from: string, to: string) => {
        const moved = await movedIn(tx);
        return moved.length === 2 && moved.every((x) => toUnits(x.usdc.replace("-", "")) === BigInt(d.price) && x.who === (x.usdc.startsWith("-") ? from : to));
      };
      for (const s of d.sales) {
        const [paid, back] = await Promise.all([horizonTx(s.tx), s.backTx ? horizonTx(s.backTx) : null]);
        const at = Date.parse(paid?.created_at ?? "");
        check((await went(s.tx, s.who, record.owner)) && sealed <= at && at < Date.parse(m.endsAt), `${file} call ${m.index}: ${s.who.slice(0, 4)}… paid the owner ${usd(d.price)} USDC while the call was sealed and not over`);
        if (s.backTx) check((await went(s.backTx, record.owner, s.who)) && Date.parse(back?.created_at ?? "") >= Date.parse(m.endsAt), `${file} call ${m.index}: ${s.who.slice(0, 4)}… never got it and had the same back after its end`);
      }
    }
    if (d.kind === "jari-work") {
      const { work: w, budget } = d;
      let paid = 0n;
      let most = 0n;
      for (const x of w.parts) {
        const ch = await p.market.channel(BigInt(x.channel));
        paid += ch.settled;
        most += ch.deposit;
        check(
          ch.status === "Closed" && ch.payer === budget.budget && ch.payee === x.owner && ch.settled === toUnits(x.paid_usdc) && ch.refunded === toUnits(x.back_usdc) && ch.deposit === toUnits(x.limit_usdc) && ch.refunded === ch.deposit - ch.settled,
          `${file} ${x.name}: the budget contract paid ${x.agent_name}'s owner ${usd(ch.settled)} USDC and got ${usd(ch.refunded)} back`,
        );
      }
      check(paid === toUnits(w.paid_usdc) && most <= toUnits(w.limit_usdc), `${file}: ${w.parts.length} agents, ${usd(paid)} USDC in all, and never more than ${w.limit_usdc} set aside`);
    }
    if (d.kind === "jari-foreman") {
      const { tree: t, person, answer } = d;
      const root = await p.market.channel(BigInt(t.pay.channel));
      check(
        root.status === "Closed" && root.payer === person.budget && root.payee === t.owner && root.settled === toUnits(answer.paid_usdc) && root.refunded === root.deposit - root.settled && countWords(answer.text) === answer.words,
        `${file}: the person's budget contract paid the Foreman's owner ${usd(root.settled)} USDC for ${answer.words} words, and got ${usd(root.refunded)} back`,
      );
      let paid = 0n;
      let most = 0n;
      for (const h of t.hires) {
        const ch = await p.market.channel(BigInt(h.channel));
        paid += ch.settled;
        most += ch.deposit;
        check(
          ch.status === "Closed" && ch.payer === t.budget && t.budget !== person.budget && ch.payee === h.owner && ch.settled === toUnits(h.paid_usdc) && ch.refunded === toUnits(h.back_usdc) && ch.deposit === toUnits(h.limit_usdc) && ch.refunded === ch.deposit - ch.settled,
          `${file} ${h.name}: the Foreman's budget contract paid ${h.agent_name}'s owner ${usd(ch.settled)} USDC and got ${usd(ch.refunded)} back`,
        );
      }
      check(t.hires.length <= 5 && paid === toUnits(t.paid_usdc) && most <= toUnits(t.limit_usdc), `${file}: ${t.hires.length} hired, ${usd(paid)} USDC in all, and never more than ${t.limit_usdc} set aside`);
    }
    if (d.kind === "jari-gain") {
      const { calls } = await recallCalls(p.chain, d.record, copyOf(d.record.owner, d.agent.id));
      for (const [i, r] of (d.rentals as any[]).entries()) {
        if (!r.settled) continue;
        const it = `${file} rental ${i + 1}`;
        // worked out from the record, which is another contract than the one that paid
        const mine = calls.filter((c) => c.startsAt >= r.startsAt && c.startsAt < r.endsAt);
        const sum = mine.reduce((n, c) => n + (c.result ?? 0n), 0n);
        const size = mine.reduce((n, c) => n + c.size, 0n);
        check(mine.length > 0 && sum === BigInt(r.settled.gain) && size === BigInt(r.settled.size), `${it}: its ${mine.length === 1 ? "call" : `${mine.length} calls`} made ${fromUnits(sum)} of the pretend 10,000`);
        check((sum > 0n && size >= BigInt(d.offer.floor)) === r.settled.earned, `${it}: so ${r.settled.earned ? "the owner" : "the renter"} gets the rent`);
        const [tx, moved] = await Promise.all([horizonTx(r.settled.tx), movedIn(r.settled.tx)]);
        const to = moved.find((m) => m.who === (r.settled.earned ? d.record.owner : r.who));
        const at = tx ? Date.parse(tx.created_at) / 1000 : Number.NaN;
        check(!!to && toUnits(to.usdc) === BigInt(d.offer.price) && at >= r.endsAt && at <= backBy(r.endsAt), `${it}: and got ${usd(d.offer.price)} USDC, ${Math.round((at - r.endsAt) / 60)} minutes after it ended`);
      }
    }
    if (d.kind === "jari-court") {
      const { court, budget, owner } = d;
      for (const x of d.cases) {
        const it = `${file} "${x.case}"`;
        const { price, fee, part, total } = courtTerms(BigInt(x.job.price));
        const j = await p.court!.job(x.job.id);
        check(!!j && textHash(x.text) === j.text && (x.answer === null ? j.answer === null : textHash(x.answer) === j.answer), `${it}: the saved ${x.answer === null ? "job hashes to what the contract holds, and there is no answer" : "job and answer hash to what the contract holds"}`);
        check(!!j && j.end === x.job.end && j.price === price && j.fee === fee && j.part === part && j.payer === x.job.payer && j.owner === owner, `${it}: the contract says "${j?.end}", for ${usd(price)} USDC with ${usd(part)} of the agent's behind it`);
        // who gets what, from the README's table
        const opened = BigInt(x.votes.length);
        const silent = 3n - opened;
        const paidBack = j?.end === "late" || j?.end === "notDone";
        const want = {
          [x.job.payer]: paidBack ? total + part + (j?.end === "notDone" ? silent * 2n * fee : 0n) : total - price - (j?.end === "done" ? opened * fee : 0n),
          [owner]: paidBack ? 0n : price + (j?.end === "done" ? silent * 2n * fee : 0n),
        };
        const last = x.steps.at(-1);
        const [first, end] = [await movedIn(x.steps[0].tx, true), await movedIn(last.tx, true)];
        const got = (who: string, all = end) => all.filter((m) => m.who === who).reduce((n, m) => n + toUnits(m.usdc.replace("-", "")) * (m.usdc.startsWith("-") ? -1n : 1n), 0n);
        check(got(x.job.payer, first) === -total && got(court, first) === total, `${it}: ${usd(total)} USDC went from the ${x.job.payer === budget ? "budget contract" : "person"} into the contract`);
        check(Object.entries(want).every(([who, n]) => got(who) === n) && got(court) === -(want[x.job.payer] + want[owner]), `${it}: at the end ${usd(want[x.job.payer])} USDC went back to the ${x.job.payer === budget ? "budget contract" : "person"}, and ${usd(want[owner])} to the agent's owner`);
        const times = x.steps.map((s: any) => Date.parse(s.at));
        if (j?.end === "late") check(times.at(-1) > Date.parse(x.job.due) && !x.steps.some((s: any) => s.what === "deliver"), `${it}: no answer came until ${x.job.due}, and it was ended after that`);
        if (!x.round) continue;
        const ask = x.steps.find((s: any) => s.what === "ask");
        const signature = await drandShort(x.round);
        check(signature === x.signature && drandTime(x.round) * 1000 >= Date.parse(ask.at) + 30_000, `${it}: the voters come from drand's round ${x.round} (${DRAND.chain.slice(0, 8)}…), which was published at least 30 seconds after the claim`);
        const three = drawOrder(signature, x.job.id, x.couldVote as { owner: string; agent: string }[]).slice(0, 3);
        check(!!j && three.map((v) => v.owner).join() === j.ballots.map((b) => b.owner).join(), `${it}: that number gives these three of ${x.couldVote.length}: ${three.map((v) => d.voters.find((k: any) => k.owner === v.owner)?.name ?? v.owner).join(", ")}`);
        check(!!j && !j.ballots.some((b) => [j.payer, j.person, j.owner].includes(b.owner)), `${it}: none of them is on one of the two sides`);
        const yes = j?.ballots.filter((b) => b.done).length ?? 0;
        const no = j?.ballots.filter((b) => b.done === false).length ?? 0;
        check(j?.end === (yes >= 2 ? "done" : no >= 2 ? "notDone" : "undecided") && x.votes.length === yes + no, `${it}: ${yes} said done, ${no} said not done`);
        const kinds = x.steps.map((s: any) => s.what).join();
        check(/^hire,take,deliver,ask,voter,seal,seal,seal,open,open,open,end$/.test(kinds), `${it}: nobody opened a vote before all three were sealed`);
      }
    }
    if (d.kind === "jari-split") {
      const { split: was } = d;
      const tx = (name: string) => d.txs.find((t: any) => t.name === name);
      for (const t of d.txs) check(JSON.stringify(await movedIn(t.hash)) === JSON.stringify(t.moved), `${file} ${t.label}: ${t.moved.map((m: any) => `${m.usdc} USDC`).join(", ") || "no USDC moved"}`);
      const [now, late] = await Promise.all([p.split!.split(BigInt(was.id)), p.split!.split(BigInt(d.lateId))]);
      check(now?.state === "cancelled" && now.members.length === now.seats && now.members.every((m) => m.paidBack), `${file} split ${was.id}: full, cancelled by its members, and each of the ${now?.seats} took a share back`);
      check(now?.members.some((m) => m.address === tx("bought").from) === true && !now?.members.some((m) => m.address === tx("for sale").from), `${file} split ${was.id}: the one who bought the place has it, the one who sold it doesn't`);
      check(late === null && tx("late, start").moved[0].usdc === `-${tx("late, back").moved[0].usdc}`, `${file} split ${d.lateId}: it didn't fill, all of it went back, and the contract holds nothing of it`);
    }
    if (d.kind === "jari-alone") {
      const ch = await p.market.channel(BigInt(d.channel));
      const [from, to] = await Promise.all([horizonTx(d.closeStartTx), horizonTx(d.finalizeTx)]);
      const waited = from && to ? (Date.parse(to.created_at) - Date.parse(from.created_at)) / 1000 : 0;
      check(ch.status === "Closed" && ch.payer === d.payer && String(ch.refunded) === d.refunded && ch.refunded === ch.deposit - ch.settled && waited >= Number(ch.refundWait), `${file} channel ${ch.id}: ${usd(ch.refunded)} USDC back without the owner, ${Math.round(waited / 60)} minutes after asking`);
    }
    if (d.kind === "jari-command") {
      const ch = await p.market.channel(BigInt(d.channel));
      const b = await new BudgetClient(p.chain, d.budget).status();
      check(ch.payer === d.budget && ch.status === "Closed" && String(ch.settled) === d.settled && ch.refunded === ch.deposit - ch.settled, `${file} channel ${ch.id}: the budget contract paid ${usd(ch.settled)} USDC and got ${usd(ch.refunded)} back`);
      check(b.agent === d.agent && b.owner === d.owner && Object.keys(b.caps.perKind).join() === "channel", `${file} budget ${d.budget.slice(0, 8)}…: its agent can open limits and nothing else`);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let bad = 0;
  const check = (ok: boolean, what: string) => {
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  };
  for (const t of jariTxs()) {
    const h = await horizonTx(t.hash);
    check(h?.successful === true, `${t.hash.slice(0, 10)}…  ${t.label}`);
  }
  await verifyJari(check);
  process.exit(bad ? 1 : 0);
}
