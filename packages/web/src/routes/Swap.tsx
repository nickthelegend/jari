/** /swap: a coin pulled in two. You type on the pale half, and every real route on Horizon races across the gap to the dark one. */
import { useEffect, useState, type CSSProperties } from "react";
import { m as motion } from "motion/react";
import { Link, useLocation } from "react-router";
import { strictSendQuote, toUnits } from "@pumasi/sdk";
import { intents, useChain, type Intent, type YieldIntent } from "../data/chain";
import { Broken, plain } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Stick, shares } from "../ui/Stick";
import { TxLines } from "../ui/TxLines";
import { Avatar, BtnIco, TeamRun } from "../ui/primitives";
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
const fit = (s: string) => ({ "--n": Math.max(3, s.replace(/[.,]/g, "").length + (s.length - s.replace(/[.,]/g, "").length) * 0.4) }) as CSSProperties;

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
  const out = q.lanes[0] && q.s !== "error" ? big(q.lanes[0].out) : "0";
  const noPath = /no strict-send path/i.test(q.e ?? "");
  return (
    <section className="sw" data-s={q.s} aria-label="Swap">
      <h1 className="sr-only">Swap</h1>
      <label className="sw-half sw-in">
        <span className="sw-k">You sell</span>
        <input inputMode="decimal" aria-label="USDC to sell" value={amt} maxLength={9} style={fit(amt)} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
        <span className="sw-t">USDC</span>
      </label>
      <div className="sw-gap" aria-live="polite">
        {q.s === "error" ? (
          <p className="sw-err">
            {noPath ? "No route for that much." : plain(q.e!)}
            {noPath ? null : (
              <button type="button" className="pill" onClick={() => setAgain((n) => n + 1)}>
                Try again
              </button>
            )}
          </p>
        ) : (
          <ol className="sw-lanes" aria-label="Routes, best first">
            {(q.lanes.length ? q.lanes : [0, 1, 2]).map((l, i) =>
              typeof l === "number" ? (
                <li key={i} className="lane" style={{ "--s": 0.02 } as CSSProperties} />
              ) : (
                <li key={i} className="lane" style={{ "--s": l.share / 100, "--i": i } as CSSProperties}>
                  <span className="lane-k">
                    {l.via} <b>{big(l.out)}</b>
                  </span>
                  <span className="lane-pipe">
                    <i />
                  </span>
                </li>
              ),
            )}
          </ol>
        )}
      </div>
      <div className="sw-half sw-out">
        <span className="sw-k">At least</span>
        <output style={fit(out)}>{out}</output>
        <span className="sw-t">XLM</span>
      </div>
      <Link to={`/app?prompt=${encodeURIComponent(`Swap ${amt || "1"} USDC to XLM with a swap intent and wait for it to settle`)}`} className="btn btn-primary btn-xl sw-go">
        Swap with Ava <BtnIco />
      </Link>
    </section>
  );
}

function Done({ i }: { i: Intent }) {
  const of = useSolvers();
  const out = tokenName(i.tokenOut);
  const s = i.winner ? of(i.winner) : null;
  const ok = i.status === "Settled" && i.reference > 0n;
  const extra = ok ? i.delivered - i.reference : 0n;
  return (
    <li>
      <Link to={`/swap/${i.id}`} className="sr" aria-label={`Swap ${i.id}: ${units(i.amountIn, 4)} ${tokenName(i.tokenIn)} to ${out}, ${i.status}${ok ? `, ${units(extra, 2)} ${out} more than it had to beat` : ""}`}>
        <span className="sr-in">
          {units(i.amountIn, 2)} <small>{tokenName(i.tokenIn)}</small>
        </span>
        {ok ? <Stick parts={shares(i.reference, extra - i.solverOut, i.solverOut)} total={Number(i.delivered)} label="" /> : <span className="sr-wait" data-open={i.status === "Open" ? "" : undefined} />}
        <span className="sr-out">{ok ? <>+{units(extra, 2)} <small>{out}</small></> : <small>{i.status}</small>}</span>
        <span className="sr-who">
          {s ? (
            <>
              <Avatar name={s.name} size={52} />
              <span className="chip chip-team">{s.team ? "team-run" : "outside"}</span>
            </>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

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
  const swaps = q.data?.swaps ?? [];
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
              <Drawer label={`${SWAP_REFUSALS.length} refused`} title="Refused on purpose">
                <TxLines rows={SWAP_REFUSALS.map((r) => ({ hash: r.hash, label: r.label, refused: reasonOf(r.label, r.reason) }))} />
              </Drawer>
              <Link to="/solvers" className="pill">
                Run a solver
              </Link>
            </header>
            {tab === "swaps" ? (
              <>
                {q.status === "ok" && !swaps.length ? <p className="sw-none">No swaps yet.</p> : null}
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
                        {settled.length}
                        <i>/{swaps.length}</i>
                      </dd>
                    </div>
                    <div>
                      <dt>Paid short</dt>
                      <dd>{settled.filter((i) => i.userOut < i.signedMin).length}</dd>
                    </div>
                  </dl>
                ) : null}
              </>
            ) : q.data?.yields.length ? (
              <>
                <div className="table-wrap yld">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="r">Parked USDC</th>
                        <th className="r">Got back</th>
                        <th className="r">Had to beat</th>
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
                  <span className="chip chip-team">Mock oracle</span>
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
