/** Two to four friends pay for one place together. It stands beside the price for one, with the same weight. */
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { answersEach, partOf, seatsLeft } from "@jari/sdk";
import { Pick } from "./Seat";
import { Doing, Progress, useRun } from "./Run";
import { pays } from "../data/format";
import { useCost } from "../data/chain";
import type { AgentRow } from "../data/nodes";
import { seatWith, useSeat } from "../data/seat";
import { ANYONE, SEATS, splitPath, startOp, startSplit, useAllowed } from "../data/splits";
import { outOfReach, useReach } from "../data/reach";
import { CallWarning, Most, Short, useNow, type Terms } from "../routes/Agent";

/** `back`: the agent can be rented with "No gain, no rent" too, and that doesn't cover a split. */
export function SplitCard({ r, terms, back = false }: { r: AgentRow; terms: Terms; back?: boolean }) {
  const seat = useSeat();
  const now = useNow();
  const go = useNavigate();
  const doing = useRun();
  const { every, n } = terms;
  const id = r.card.plans.find((p) => p.every === every)?.id;
  const plan = id ? seat.plans[id] : undefined;
  const most = useAllowed(id);
  // how many were picked on the split page
  const asked = String((useLocation().state as { of?: number } | null)?.of);
  const [picked, pick] = useState(SEATS.find((s) => s === asked) ?? "4");
  const seats = Math.min(Number(picked), most);
  const each = plan && most ? partOf(plan.pricePerPeriod, n, seats) : null;
  const away = r.card.state !== "online";
  const fee = useCost(each && !doing.busy && !away ? `split:${id}:${n}:${seats}` : null, () => startOp(plan!.id, n, seats));
  const reach = useReach(fee, each ?? 0n);
  // only where its owner allows it, and there is a place to share
  if (most < 2 || !plan || seatWith(seat, r) || seatsLeft(r.card.seats) === 0) return null;
  const answers = answersEach(plan.callsPerPeriod, seats);
  return (
    <section className="j-seat s-card" id="split" aria-label="Split it">
      <div className="j-terms">
        <h2>Split it</h2>
        <p className="j-price">
          <b>{pays(each!)}</b> USDC each
        </p>
      </div>
      <Pick label="How many of you" hide big value={String(seats)} onChange={pick} options={SEATS.filter((s) => Number(s) <= most).map((s) => [s, Number(s) === seats ? `${s} people` : s] as const)} />
      <p className="j-fine">{r.card.trades ? "Each of you sees every call." : `${answers} ${answers === 1 ? "answer" : "answers"} each, every ${every}.`} {ANYONE}{back ? " “No gain, no rent” doesn't cover a split." : null}</p>
      <p className="j-fine">{n === 1 ? "No refund once the seat starts." : "Cancelling needs a group vote."}</p>
      <CallWarning r={r} now={now} periods={n} plan={plan} />
      <Short reach={doing.busy ? null : reach} trades={Boolean(r.card.trades)} />
      <button type="button" className="btn btn-primary btn-xl" aria-busy={doing.busy} disabled={doing.busy || away || outOfReach(reach)} onClick={() => void doing.run(async (step) => go(splitPath(await startSplit(r, plan, n, seats, step))))}>
        {doing.busy ? <Doing r={doing} or="Starting" /> : away ? "Offline now" : `Start a split, ${pays(each!)} USDC`}
      </button>
      <Most fee={fee} />
      <Progress r={doing} />
    </section>
  );
}
