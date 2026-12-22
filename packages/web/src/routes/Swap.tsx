/** /swap: a coin pulled in two. You type on the pale half, and every real route on Horizon races across the gap to the dark one. */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { m as motion } from "motion/react";
import { Link, useLocation } from "react-router";
import { strictSendQuote, toUnits } from "@pumasi/sdk";
import { intents, useChain, type Intent, type YieldIntent } from "../data/chain";
import { Broken, plain } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Rail, part } from "../ui/Rail";
import { TxLines } from "../ui/TxLines";
import { Avatar, BtnIco, heads, TeamRun } from "../ui/primitives";
import { useSolvers } from "../ui/Solver";
import { units } from "../data/format";
import { PROOF, D, tokenName } from "../data/recorded";

const SWAP_REFUSALS = PROOF.filter((p) => p.area === "Swap" && p.expect !== "success");
export const reasonOf = (label: string, reason?: string) => reason ?? /BidTooLow|NotWinner|BelowReference/.exec(label)?.[0] ?? "Refused";

interface Lane {
  via: string;
  out: bigint;
  share: number;
}
type Race = { s: "idle" | "loading" | "ok" | "error"; lanes: Lane[]; e?: string };

/** Horizon's own list of paths for this amount, best first. Nothing is ranked or made up here. */
async function race(amount: string): Promise<Lane[]> {
  const v = await strictSendQuote({ code: "USDC", issuer: D.tokens.usdcClassic.split(":")[1] }, toUnits(amount), "native", D.horizon);
  const rec = (JSON.parse(v.raw) as { _embedded: { records: { destination_amount: string; path: { asset_code?: string }[] }[] } })._embedded.records;
  const rows = rec.map((r) => ({ via: r.path.map((p) => p.asset_code ?? "XLM").join(" + ") || "Direct", out: toUnits(r.destination_amount) }));
  rows.sort((a, b) => (b.out > a.out ? 1 : -1));
  return rows.slice(0, 5).map((r) => ({ ...r, share: Number((r.out * 10000n) / rows[0].out) / 100 }));
}

const big = (v: bigint) => units(v, v >= 10_000_000_000n ? 0 : 2);
export const fit = (s: string) => ({ "--n": Math.max(3, s.replace(/[.,]/g, "").length + (s.length - s.replace(/[.,]/g, "").length) * 0.4) }) as CSSProperties;

function Coin() {
  const [amt, setAmt] = useState("5");
  const [again, setAgain] = useState(0);
  const [q, setQ] = useState<Race>({ s: "loading", lanes: [] });
  useEffect(() => {
    if (!/^\d+(\.\d{1,7})?$/.test(amt) || Number(amt) <= 0) return setQ({ s: "idle", lanes: [] });
    let live = true;
    setQ((o) => ({ s: "loading", lanes: o.lanes }));
    const t = setTimeout(() => {
      race(amt)
        .then((lanes) => live && setQ({ s: "ok", lanes }))
        .catch((e) => live && setQ({ s: "error", lanes: [], e: (e as Error).message }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [amt, again]);
  const out = q.s === "idle" ? "0" : q.lanes[0] && q.s !== "error" ? big(q.lanes[0].out) : ""; // no price yet, no number
  const noPath = /no strict-send path/i.test(q.e ?? "");
  const n = q.lanes.length;
  return (
    <section className="sw" data-s={q.s} aria-label="Swap">
      <h1 className="sr-only">Swap</h1>
      <label className="sw-half sw-in">
        <Half side="l" />
        <span className="sw-k">You sell</span>
        <input inputMode="decimal" aria-label="USDC to sell" value={amt} maxLength={9} style={fit(amt)} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
        <span className="sw-t">USDC</span>
      </label>
      <div className="sw-gap" aria-live="polite">
        {q.s === "error" ? (
          <p className="sw-err">
            {noPath ? "No route for that much." : plain(q.e!)}
            {noPath ? null : (
              <button type="button" className="pill" onClick={() => setAgain((x) => x + 1)}>
                Try again
              </button>
            )}
          </p>
        ) : (
          <ol className="sw-lanes" data-n={n} aria-label="Routes, best first">
            {(n ? q.lanes : [null, null, null]).map((l, i) => (
              <li key={i} className="lane" aria-label={l ? `${l.via === "Direct" ? "Straight swap" : `Through ${l.via}`}: ${big(l.out)} XLM` : undefined}>
                {l ? (
                  <span className="lane-k" title={l.via === "Direct" ? "Straight swap" : `Through ${l.via}`}>
                    {i === 0 ? (n > 1 ? `Best of ${n} routes` : "Only route") : null} <b>{big(l.out)} XLM</b>
                  </span>
                ) : null}
                <Rail kind={i ? "chrome" : "white"} share={l && q.s !== "loading" ? l.share / 100 : 0.04} i={i} />
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="sw-half sw-out">
        <Half side="r" />
        <span className="sw-k">You get at least</span>
        <output style={fit(out)}>{out}</output>
        <span className="sw-t">XLM</span>
      </div>
      <Link to={`/app?prompt=${encodeURIComponent(`Swap ${amt || "1"} USDC to XLM with a swap intent and wait for it to settle`)}`} className="btn btn-primary btn-xl sw-go">
        Swap with Ava <BtnIco />
      </Link>
    </section>
  );
}

/** Half of the coin, rendered with its rim running round the cut, and its reflection in the floor. On a phone the halves are the top and the bottom. */
export const Half = ({ side, upright = false }: { side: "l" | "r"; upright?: boolean }) => (
  <span className="half-art" aria-hidden="true">
    <picture>
      {upright ? null : <source media="(max-width: 767px)" srcSet={`/art/half-${side === "l" ? "t" : "b"}.webp`} />}
      <img src={`/art/half-${side}.webp`} alt="" width={778} height={1490} />
    </picture>
    <img className="half-floor" src={`/art/half-${side}-floor.webp`} alt="" width={778} height={259} />
  </span>
);

function Done({ i }: { i: Intent }) {
  const of = useSolvers();
  const [tin, tout] = [tokenName(i.tokenIn), tokenName(i.tokenOut)];
  const s = i.winner ? of(i.winner) : null;
  const ok = i.status === "Settled" && i.reference > 0n;
  const more = ok ? i.userOut - i.reference : 0n;
  return (
    <li>
      <Link to={`/swap/${i.id}`} className="sr" aria-label={ok ? `Swap ${i.id}: ${units(i.amountIn, 2)} ${tin} sold, ${units(i.userOut, 2)} ${tout} received, ${units(more, 2)} above the market price` : `Swap ${i.id}: ${units(i.amountIn, 2)} ${tin}, ${i.status}`}>
        <span className="sr-in">
          {units(i.amountIn, 2)} <small>{tin}</small>
        </span>
        <span className="sr-rails">
          {ok ? (
            <>
              <Rail kind="white" share={1} />
              <Rail kind="chrome" share={part(i.reference, i.userOut)} />
            </>
          ) : (
            <span className="sr-state">{i.status}</span>
          )}
        </span>
        <span className="sr-out">
          {ok ? units(i.userOut, 2) : 0} <small>{tout}</small>
        </span>
        <span className="sr-more">{ok ? `+${units(more, 2)}` : null}</span>
        <span className="sr-who">
          {s ? (
            <>
              <Avatar name={s.name} size={44} /> {s.team ? <TeamRun /> : <span className="chip chip-team">outside</span>}
            </>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** Ordinary swaps first: on testnet some pools are so far off that a five dollar swap comes back eight times larger. */
const ordinary = (i: Intent) => i.reference > 0n && i.userOut < i.reference * 2n;
const inOrder = (l: Intent[]) => [...l.filter((i) => i.status === "Open"), ...l.filter((i) => i.status !== "Open" && ordinary(i)), ...l.filter((i) => i.status !== "Open" && !ordinary(i))];

const YieldRow = ({ y, name }: { y: YieldIntent; name: string }) => (
  <tr>
    <td className="r mono">{units(y.amount, 4)}</td>
    <td className="r mono">{y.got > 0n ? units(y.got, 7) : "0"}</td>
    <td className="r mono">{y.benchmark > 0n ? units(y.benchmark, 7) : "0"}</td>
    <td className="r mono">{units(y.surplus, 7)}</td>
    <td>
      {y.solver ? name : y.status} {y.solver ? <TeamRun /> : null}
    </td>
  </tr>
);

const FIRST = 6;
export function Swap() {
  const q = useChain("intents", intents);
  const { hash } = useLocation();
  const [tab, setTab] = useState<"swaps" | "yield">(hash === "#yield" ? "yield" : "swaps");
  const [all, setAll] = useState(false);
  const of = useSolvers();
  useEffect(() => {
    if (hash === "#yield") setTab("yield");
  }, [hash]);
  const swaps = useMemo(() => inOrder(q.data?.swaps ?? []), [q.data]);
  const settled = swaps.filter((i) => i.status === "Settled" && i.reference > 0n);
  return (
    <>
      <Coin />
      <section className="sw-past wrap" id="yield" aria-label="Past swaps" aria-busy={q.status === "loading"}>
        {q.status === "error" ? <Broken error={q.error} retry={q.retry} /> : null}
        {q.status !== "error" ? (
          <>
            <header className="sw-bar">
              <div className="wall-tabs sw-tabs" role="group" aria-label="Show">
                {([["swaps", "Swaps", swaps.length], ["yield", "Yield", q.data?.yields.length]] as const).map(([id, label, n]) => (
                  <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                    {tab === id ? <motion.span layoutId="sw-tab" className="wall-on" transition={{ type: "spring", stiffness: 340, damping: 30 }} /> : null}
                    {label} {n ? <b>{n}</b> : null}
                  </button>
                ))}
              </div>
              <Drawer label={`${SWAP_REFUSALS.length} bad bids refused`} title="Refused by the contract">
                <TxLines rows={SWAP_REFUSALS.map((r) => ({ hash: r.hash, label: r.label, refused: reasonOf(r.label, r.reason) }))} />
              </Drawer>
              <Link to="/solvers" className="pill">
                Run a solver
              </Link>
            </header>
            {tab === "swaps" ? (
              <>
                {q.status === "ok" && !swaps.length ? <p className="sw-none">No swaps yet.</p> : null}
                <p className="sr sr-head" aria-hidden="true">
                  <span>Sold</span>
                  <span className="sr-keys">
                    <Rail kind="white" share={1} /> Got <Rail kind="chrome" share={1} /> Market price
                  </span>
                  <span>Got</span>
                  <span>Above market</span>
                  <span>Solver</span>
                </p>
                <ul className="srs">{q.status === "loading" ? Array.from({ length: 4 }, (_, i) => <li key={i} className="sr sr-load" />) : (all ? swaps : swaps.slice(0, FIRST)).map((i) => <Done key={i.id.toString()} i={i} />)}</ul>
                {!all && swaps.length > FIRST ? (
                  <div className="wall-more">
                    <button type="button" className="btn btn-primary btn-xl" onClick={() => setAll(true)}>
                      All {swaps.length}
                    </button>
                  </div>
                ) : null}
                {settled.length ? (
                  <dl className="sw-sums">
                    <div>
                      <dt>Settled</dt>
                      <dd>
                        {settled.length} <i>of {swaps.length}</i>
                      </dd>
                    </div>
                    <div>
                      <dt>Paid under the minimum</dt>
                      <dd>{settled.filter((i) => i.userOut < i.signedMin).length}</dd>
                    </div>
                  </dl>
                ) : null}
              </>
            ) : q.data?.yields.length ? (
              <>
                <div className="table-wrap yld">
                  <table className="table" style={heads("Parked USDC", "Got back", "Blend alone", "Extra", "Solver")}>
                    <thead>
                      <tr>
                        <th className="r">Parked USDC</th>
                        <th className="r">Got back</th>
                        <th className="r">Blend alone</th>
                        <th className="r">Extra</th>
                        <th>Solver</th>
                      </tr>
                    </thead>
                    <tbody>
                      {q.data.yields.map((y) => (
                        <YieldRow key={y.id.toString()} y={y} name={y.solver ? of(y.solver).name : ""} />
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="yld-more">
                  <span className="chip chip-team">Test prices</span>
                  <Drawer label="On chain" title="Yield">
                    {q.data.yields.map((y) => (
                      <Facts
                        key={y.id.toString()}
                        rows={[
                          ["Yield intent", `#${y.id}, ${y.status.toLowerCase()}`],
                          ["Solver's share", `${y.solverBps / 100}% of the extra`],
                          ["Held at least", `${y.minSecs} seconds`],
                          ["Trader got", `${units(y.userOut, 7)} ${tokenName(y.token)}`],
                          ["Pool", <span className="mono">{y.pool ?? y.benchPool}</span>],
                          ["Prices", "Blend's own testnet oracle, which is a mock"],
                        ]}
                      />
                    ))}
                  </Drawer>
                </div>
              </>
            ) : q.status === "ok" ? (
              <p className="sw-none">No yield swaps yet.</p>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}
