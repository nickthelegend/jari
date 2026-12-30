/** Good or lucky, for a record that somebody only tells: "8 right out of 10". Under it, the records nobody can edit. */
import { Link, useSearchParams } from "react-router";
import { LUCK, coinsWith } from "@jari/sdk";
import { signed } from "../ui/Curve";
import { LuckMark, OF, useLuck } from "../ui/Luck";
import { Pic } from "../ui/primitives";
import { Chair } from "../ui/Seat";
import { traderPath, useCalls, useTraders, type Trader } from "../data/traders";
import { faceOf } from "./Trader";

/** What the number says about two typed ones. Few calls say nothing, however good they look. */
export function toldLuck(right: number, of: number): { coins: string; share: number; means: string } | null {
  const n = coinsWith(right, of);
  if (n === null) return null;
  return {
    coins: n < 0.5 ? "Fewer than 1" : Math.round(n).toLocaleString("en"),
    share: Math.round(n),
    means: of < LUCK.enough ? "Too few calls to tell." : n > LUCK.flippers / 2 ? "" : n > LUCK.rare ? "That can be luck." : "Luck is a poor explanation, if it's true.",
  };
}

/** 1,000 coins, and the first `n` of them shine. */
function Coins({ n, cols }: { n: number; cols: number }) {
  const [rows, full, rest] = [LUCK.flippers / cols, Math.floor(n / cols), n % cols];
  const dots = `coins-${cols}`;
  return (
    <svg className="l-coins" data-cols={cols} viewBox={`0 0 ${cols} ${rows}`} aria-hidden>
      {["dim", "lit"].map((k) => (
        <pattern key={k} id={`${dots}-${k}`} width={1} height={1} patternUnits="userSpaceOnUse">
          <circle cx={0.5} cy={0.5} r={0.36} className={`l-${k}`} />
        </pattern>
      ))}
      <rect width={cols} height={rows} fill={`url(#${dots}-dim)`} />
      <path d={`M0 0H${cols}V${full}H${rest}V${full + (rest ? 1 : 0)}H0Z`} fill={`url(#${dots}-lit)`} />
    </svg>
  );
}

/** One of ours: what it made, its coins, and the way to rent it. */
function Kept({ t }: { t: Trader }) {
  const luck = useLuck(t, useCalls(t));
  const { record: r } = t;
  const open = t.row?.card.state === "online";
  return (
    <li className="l-kept">
      <Link to={traderPath(t)}>
        <Chair who={faceOf(t)} small />
        <span>
          <b>{t.name}</b>
          {r.finished ? `${signed(r.resultPct)} after ${r.finished} calls` : "No calls yet"}
        </span>
      </Link>
      <LuckMark luck={luck} coin />
      <Link to={traderPath(t)} className={`btn btn-sm ${open ? "btn-primary" : "btn-dark"}`} aria-label={`${open ? "Rent" : "See"} ${t.name}`}>
        {open ? "Rent" : "See"}
      </Link>
    </li>
  );
}

const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);

export function Told() {
  const [q, setQ] = useSearchParams();
  const [right, of] = [digits(q.get("right") ?? "8"), digits(q.get("of") ?? "10")];
  const { traders, loaded, error } = useTraders();
  const said = right && of ? toldLuck(Number(right), Number(of)) : null;
  const field = (name: string, value: string, set: (v: string) => Record<string, string>) => (
    <input inputMode="numeric" autoComplete="off" aria-label={name} value={value} style={{ width: `${Math.max(2, value.length) * 0.62 + 0.5}em` }} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setQ(set(digits(e.target.value)), { replace: true })} />
  );
  return (
    <div className="j-page wrap">
      <h1 className="j-h1">Good or lucky?</h1>
      <section className="t-luck l-told">
        <Pic className="t-coin" src="/art/coin.webp" alt="" width={320} height={280} eager />
        <p className="l-say">
          {field("Calls that were right", right, (v) => ({ right: v, of }))} right out of {field("All calls", of, (v) => ({ right, of: v }))}
        </p>
        <header aria-live="polite">
          {said ? (
            <>
              <b>
                {said.coins} of {OF}
              </b>
              <p>coin flippers do as well or better. {said.means}</p>
            </>
          ) : (
            <p>{right && of ? `${right} right out of ${of} can't be.${Number(of) > 10_000 ? " It counts up to 10,000 calls." : ""}` : "Type both numbers."}</p>
          )}
        </header>
        <Coins n={said?.share ?? 0} cols={50} />
        <Coins n={said?.share ?? 0} cols={25} />
        <p className="l-note">A typed record proves nothing by itself. Losers can be left out.</p>
      </section>
      <section className="l-list" aria-busy={!loaded}>
        <h2>Nobody can edit these</h2>
        {error ? (
          <p className="j-warn" role="alert">
            Stellar can't be read now: {error}
          </p>
        ) : null}
        <ul>
          {traders
            .filter((t) => t.ours)
            .map((t) => (
              <Kept key={t.ref.n} t={t} />
            ))}
        </ul>
        {loaded ? <p className="j-fine">Reflector's prices, not real fills. Past results are not a promise.</p> : null}
      </section>
    </div>
  );
}
