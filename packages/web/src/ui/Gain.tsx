/** "No gain, no rent": the card that offers it, a rental of that kind while it runs and after, and how all of them ended. */
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { RECORD, backBy, inRental, type GainEnd, type Offer } from "@jari/sdk";
import { Doing, Progress, Slow, Wrong, useRun } from "./Run";
import { Chair } from "./Seat";
import { TxLink } from "./primitives";
import { P, useCost } from "../data/chain";
import { clock, short, units, usd, when } from "../data/format";
import { rentWithOffer, runs, takeRentBack, useEnded, useGains, type Mine } from "../data/gain";
import { addrUrl, isTeam } from "../data/recorded";
import { outOfReach, useReach } from "../data/reach";
import { ASKING } from "../data/seat";
import type { List, Trader } from "../data/traders";
import { HowLong, Most, Short, plainRule, type Terms } from "../routes/Agent";

export const NO_GAIN = "No gain, no rent";
/** Of the made-up account: "−3.03 on a pretend 10,000". */
const made = (gain: bigint) => `${gain > 0n ? "+" : ""}${usd(gain, 2)} on a pretend ${units(RECORD.account, 0)}`;

/** How much of its account it has put on one call so far. That is what a lucky agent would raise. */
function bets(list: List | null): string {
  if (!list || !list.calls.length) return "…";
  const sizes = list.calls.map((c) => Math.round(c.sizePct));
  const most = Math.max(...sizes);
  return `${Math.min(...sizes) === most ? "" : "up to "}${most}% at a time`;
}

/** What has to be known before somebody pays, and nothing else. `first`: when they see their first call. */
export function OfferCard({ t, offer, terms, list, first, now, without }: { t: Trader; offer: Offer; terms: Terms; list: List | null; first: number | null; now: number; without: () => void }) {
  const r = t.row!;
  const doing = useRun();
  const { busy } = doing;
  const fee = useCost(busy ? null : `gain:${t.ref.owner}:${t.ref.n}:${offer.secs}`, () => P.gain!.rentOp(ASKING, { ...t.ref, offer }));
  const reach = useReach(fee, offer.price);
  const rows: [string, string][] = [
    ["Made money", "Its calls together end above 0"],
    ["It has to bet", `${units(offer.floor, 0)} of ${units(RECORD.account, 0)}, or you're repaid`],
    ["It bets", bets(list)],
    ["Rent back", `Within hours, ${when(Math.ceil(backBy(now + offer.secs) / 60) * 60)} at the latest`],
    ["Your first call", first === null ? "Now" : `At ${when(first)}`],
  ];
  return (
    <>
      <div className="j-terms">
        <p className="j-price">
          <b>{usd(offer.price, 2)}</b> USDC / {terms.n === 1 ? terms.every : `${terms.n} ${terms.every}s`}
        </p>
        <span className="j-seats">No seat limit</span>
      </div>
      <HowLong terms={terms} />
      <p className="g-says">If the agent makes no money while you rent it, your rent comes back.</p>
      <dl className="g-deal">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="j-fine">
        A lucky agent that bets big can keep your rent. This pays you back when it fails. It doesn't prove skill. It doesn't trade for you.
        {plainRule(r) ? (
          <>
            {" "}
            <Link to="/docs#rules">Its rule is public.</Link>
          </>
        ) : null}
      </p>
      <p className="j-fine">You can’t cancel this rental.</p>
      <Short reach={busy ? null : reach} trades />
      <button type="button" className="btn btn-primary btn-xl" aria-busy={busy} disabled={busy || outOfReach(reach)} onClick={() => void doing.run((step) => rentWithOffer(r, t.ref, offer, step))}>
        {busy ? <Doing r={doing} or="Renting" /> : `Rent, ${usd(offer.price, 2)} USDC`}
      </button>
      <div className="g-foot">
        <Most fee={fee} />
        {busy ? null : (
          <button type="button" className="g-other" onClick={without}>
            Rent it without this
          </button>
        )}
      </div>
      <Progress r={doing} />
    </>
  );
}

/** While it runs: your chair, as with every rental, and what becomes of the rent. */
export function YoursNow({ m, now, open }: { m: Mine; now: number; open: { startsAt: number }[] }) {
  return (
    <section className="j-seat is-yours" aria-label="Your rental">
      <Chair who="you" small />
      <div>
        <h2>You rent it</h2>
        <b className="j-num">{clock(Math.max(0, m.rental.endsAt - now))}</b>
      </div>
      <p className="j-fine">If it makes no money, your {usd(m.rental.offer.price, 2)} USDC comes back.{open.length && !theirs(m, open) ? " The call that runs now began before you paid, so it isn't yours." : null}</p>
    </section>
  );
}

/** For so long after it has ended, the page still says what became of it. */
const REMEMBER = 2 * 86_400;
/** After it: how it stands, then who got the rent. */
function After({ m, end }: { m: Mine; end: GainEnd | undefined }) {
  const doing = useRun();
  const { rental, now: s } = m;
  const price = `${usd(rental.offer.price, 2)} USDC`;
  const sum = end?.gain ?? s?.gain;
  const card = (title: string, more?: ReactNode) => (
    <section className="j-seat" aria-label="Your last rental">
      <h2>{title}</h2>
      {sum === undefined || (rental.earned === null && s?.is === "running") ? null : (
        <p className="j-fine">
          Its calls made {made(sum)}. {end ? <TxLink hash={end.tx} label="Stellar" /> : null}
        </p>
      )}
      {more}
      <Slow r={doing} />
      <Wrong text={doing.error} />
    </section>
  );
  if (rental.earned === false) return card(`${price} is back.`);
  if (rental.earned) return card("It made money, so its owner has your rent.");
  if (!s) return null;
  if (s.is === "running") return card("Your time is over.", <p className="j-fine">{m.waits ? `Your last call ends at ${when(m.waits)}. Then it's clear who gets the ${price}.` : `Its last result comes soon. Then it's clear who gets the ${price}.`}</p>);
  if (s.is === "back")
    return card(
      "It made no money.",
      <button type="button" className="btn btn-xl btn-primary" aria-busy={doing.busy} disabled={doing.busy} onClick={() => void doing.run((step) => takeRentBack(m, step))}>
        {doing.busy ? <Doing r={doing} or="Getting it back" /> : `Take ${price} back`}
      </button>,
    );
  return card("It made money, so its owner gets your rent.");
}
export function YoursAfter({ t, now }: { t: Trader; now: number }) {
  const ended = useEnded(t.ref);
  const m = useGains(t.ref).find((x) => !runs(x, now) && now < x.rental.endsAt + REMEMBER);
  return m ? <After key={m.rental.k} m={m} end={ended.find((e) => e.who === m.rental.who && e.k === m.rental.k)} /> : null;
}

const FIRST = 4;
/** How every rental of this kind ended, whoever's it was. Ours are marked. */
export function Ended({ t }: { t: Trader }) {
  const ended = useEnded(t.ref);
  const [all, setAll] = useState(false);
  if (!ended.length) return null;
  return (
    <section className="t-calls g-ended" id="no-gain-no-rent">
      <header>
        <h2>{NO_GAIN}</h2>
      </header>
      <ul>
        {(all ? ended : ended.slice(0, FIRST)).map((e) => (
          <li key={`${e.who}/${e.k}`}>
            <h3>{e.earned ? "The owner got the rent" : "The rent went back"}</h3>
            <p>
              Its calls made {made(e.gain)}
            </p>
            {isTeam(e.who) ? (
              <span className="j-tag">Ours</span>
            ) : (
              <a className="tx-link mono" href={addrUrl(e.who)} target="_blank" rel="noreferrer">
                {short(e.who)}
              </a>
            )}
            <b>{usd(e.price, 2)} USDC</b>
            <TxLink hash={e.tx} label={when(e.at)} />
          </li>
        ))}
      </ul>
      {!all && ended.length > FIRST ? (
        <button type="button" className="btn btn-ghost" onClick={() => setAll(true)}>
          All {ended.length}
        </button>
      ) : null}
    </section>
  );
}

/** Does this open call belong to the rental? One that began before it doesn't count, so it isn't shown to them either. */
export const theirs = (m: Mine, open: { startsAt: number }[]) => open.some((c) => inRental(m.rental, c));
