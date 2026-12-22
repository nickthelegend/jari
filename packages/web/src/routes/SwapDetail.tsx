/** /swap/:id: one swap as a split stick. Each person stands on the piece they got. */
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useParams } from "react-router";
import { sha256Hex } from "@pumasi/sdk";
import { intentFull, latestLedger, useChain, type IntentFull } from "../data/chain";
import { receiptFrom } from "../data/derive";
import { STRANGER, STRANGER_DARK, bustOf } from "../ui/art";
import { Broken } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Stick, shares } from "../ui/Stick";
import { TxLines } from "../ui/TxLines";
import { Addr, Avatar, Copy, Icon, TeamRun, TxLink } from "../ui/primitives";
import { useSolvers } from "../ui/Solver";
import { bps, exact, units } from "../data/format";
import { PAIR_CHECKS, REC_INTENTS, D, contractUrl, nameOf, quoteText, tokenName } from "../data/recorded";
import { reasonOf } from "./Swap";

const WORD: Record<string, string> = { Open: "Open", Settled: "Settled", Expired: "Expired", Cancelled: "Cancelled" };

function OnChain({ f }: { f: IntentFull }) {
  const r = receiptFrom(f);
  const rec = REC_INTENTS[r.id];
  const extra = r.delivered > r.reference ? r.delivered - r.reference : 0n;
  const quote = useMemo(() => {
    const t = r.quoteHash ? quoteText(r.quoteHash) : undefined;
    return t ? sha256Hex(t) === r.quoteHash : null;
  }, [r.quoteHash]);
  const done = r.status === "Settled";
  const rows: [string, ReactNode][] = [
    ["Swap", `#${r.id}${r.postedLedger ? `, posted at ledger ${r.postedLedger.toLocaleString("en-US")}` : ""}`],
    ["Posted by", r.user ? <Addr a={r.user} copy /> : "Unknown"],
    ["Signed floor", `${exact(r.signedMin)} ${r.tokenOut}`],
    [
      "Floor's quote",
      r.quoteHash ? (
        <>
          <span className="mono">{r.quoteHash}</span> <Copy text={r.quoteHash} label="Copy quote hash" />
          <br />
          {quote === null ? "The quote file is not in this repo" : quote ? "Hashed again here: it matches" : "Hashed again here: it does not match"}
        </>
      ) : (
        "None"
      ),
    ],
  ];
  if (rec?.quote?.url)
    rows.push([
      "Quoted by",
      <>
        <a href={rec.quote.url} target="_blank" rel="noreferrer">
          Horizon strict-send
        </a>
        {rec.quote.fetchedAt ? `, ${rec.quote.fetchedAt.slice(0, 19).replace("T", " ")} UTC` : ""}
        {rec.quote.path?.length ? `, via ${rec.quote.path.map((p) => p.split(":")[0]).join(", ")}` : ""}
      </>,
    ]);
  if (done)
    rows.push(
      ["Soroswap quote", `${exact(r.quote)} ${r.tokenOut} at ledger ${r.ledger.toLocaleString("en-US")}`],
      ["Had to beat", `${exact(r.reference)} ${r.tokenOut}, the ${r.quote >= r.signedMin ? "Soroswap quote" : "signed floor"} (the larger of the two)`],
      ["Delivered", `${exact(r.delivered)} ${r.tokenOut}, measured by the contract`],
      ["Extra", `${exact(extra)} ${r.tokenOut}`],
      ["To the trader", `${exact(r.userOut)} ${r.tokenOut}`],
      ["To the solver", `${exact(r.solverOut)} ${r.tokenOut}, ${bps(r.solverBps)} of the extra`],
      ["Solved by", r.solver ? <Addr a={r.solver} copy /> : "Nobody"],
    );
  if (r.promisedOut) rows.push([done ? "Winning bid" : "Best bid", `${exact(r.promisedOut)} ${r.tokenOut}`]);
  if (r.settleTx) rows.push(["Settled in", <><TxLink hash={r.settleTx} full /> <Copy text={r.settleTx} label="Copy transaction" /></>]);
  r.legs?.forEach((l, n) =>
    rows.push([
      `Route${r.legs!.length > 1 ? ` ${n + 1}` : ""}`,
      <>
        {units(l.amountIn, 4)} {r.tokenIn}, {l.pairs.length} {l.pairs.length > 1 ? "pools" : "pool"}
        {l.pairs.map((p) => (
          <p key={p} className="route-pool">
            <Addr a={p} plain />
            {PAIR_CHECKS[p] ? <>Created by <Addr a={PAIR_CHECKS[p].creator} plain /> on {PAIR_CHECKS[p].created.slice(0, 10)}. {PAIR_CHECKS[p].ok ? "Not ours: our 20 accounts hold none of it." : "Check failed."}</> : "Its creator is not in our recorded check."}
          </p>
        ))}
      </>,
    ]),
  );
  return (
    <>
      <Facts rows={rows} />
      {rec?.txs.length ? (
        <>
          <h3>Transactions</h3>
          <TxLines rows={rec.txs.map((t) => ({ hash: t.hash, label: t.label, refused: t.expect === "success" ? undefined : reasonOf(t.label, t.reason) }))} />
        </>
      ) : null}
      {rec?.notes?.length ? (
        <>
          <h3>Notes from the run</h3>
          {rec.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </>
      ) : null}
      <a className="btn btn-outline" href={contractUrl(D.contracts.intents.contract)} target="_blank" rel="noreferrer">
        Contract <Icon name="ext" size={16} />
      </a>
    </>
  );
}

function Bids({ f }: { f: IntentFull }) {
  const of = useSolvers();
  const i = f.intent;
  const unit = tokenName(i.tokenOut);
  const line = i.status === "Settled" ? i.reference : i.signedMin;
  const bids = [...f.bids].sort((a, b) => (b.promisedOut > a.promisedOut ? 1 : -1));
  const no = (REC_INTENTS[i.id.toString()]?.txs ?? []).filter((t) => t.expect !== "success");
  return (
    <>
      <ol className="lines bid-lines">
        {bids.map((b, n) => {
          const s = of(b.solver);
          const more = line > 0n ? Number(((b.promisedOut - line) * 1000n) / line) / 10 : 0;
          return (
            <li key={b.solver + b.ledger}>
              <Avatar name={s.name} size={52} />
              <span>
                <b>{s.name}</b> {s.team ? <TeamRun /> : <span className="chip chip-solid">outside</span>}
                <br />
                {b.solver === i.winner || (!i.winner && n === 0) ? (i.status === "Settled" ? "Won" : "Leading") : "Outbid"}
              </span>
              <span>
                <b>
                  {units(b.promisedOut, 4)} {unit}
                </b>
                <br />
                {more >= 0 ? "+" : "−"}
                {Math.abs(more).toFixed(1)}%
              </span>
            </li>
          );
        })}
        {bids.length ? null : <li>No bids yet.</li>}
      </ol>
      <Facts
        rows={[
          [i.status === "Settled" ? "Had to beat" : "Signed floor", `${units(line, 4)} ${unit}`],
          ["Solver keeps", `${bps(i.solverBps)} of the extra`],
        ]}
      />
      {no.length ? (
        <>
          <h3>Refused</h3>
          <TxLines rows={no.map((t) => ({ hash: t.hash, label: t.label, refused: reasonOf(t.label, t.reason) }))} />
        </>
      ) : null}
    </>
  );
}

export function SwapDetail() {
  const { id = "" } = useParams();
  const reduce = useReducedMotion();
  const real = /^\d+$/.test(id);
  const f = useChain(real ? `intent:${id}` : null, () => intentFull(id));
  const led = useChain("ledger", latestLedger);
  const of = useSolvers();
  const missing = !real || /NotFound|not found|#\d+\)/i.test(f.error ?? "");
  if (!real || f.status === "error")
    return (
      <Broken error={real ? f.error! : `${id} is not a swap number.`} retry={real && !missing ? f.retry : undefined} say={missing ? "There is no such swap." : undefined}>
        <Link to="/swap" className="pill">
          Swaps
        </Link>
      </Broken>
    );
  if (f.status === "loading")
    return (
      <div className="sd" aria-busy="true">
        <p className="sr-only" role="status">
          Reading the swap
        </p>
        <div className="sd-row">
          <span className="stk sd-load" />
        </div>
      </div>
    );
  const i = f.data.intent;
  const [tin, tout] = [tokenName(i.tokenIn), tokenName(i.tokenOut)];
  const done = i.status === "Settled" && i.reference > 0n;
  const best = f.data.bids.reduce((m, b) => (b.promisedOut > m ? b.promisedOut : m), 0n);
  // an open swap shows the best promise so far, split the way the contract would split it
  const top = done ? i.delivered : best > i.signedMin ? best : i.signedMin;
  const had = done ? i.reference : i.signedMin;
  const extra = top > had ? top - had : 0n;
  const cut = done ? i.solverOut : (extra * BigInt(i.solverBps)) / 10_000n;
  const p = shares(had, extra - cut, cut);
  const s = i.winner ? of(i.winner) : null;
  const ava = /^Ava/.test(nameOf(i.user) ?? "");
  const trader = ava ? bustOf("Ava")! : STRANGER;
  const solver = (s && bustOf(s.name)) ?? STRANGER_DARK;
  const left = i.status === "Open" && led.status === "ok" ? Math.max(0, i.bidUntil - led.data) * 5 : null;
  const at = (n: 0 | 1 | 2) => ({ "--x": `${p.slice(0, n).reduce((a, b) => a + b, 0) + p[n] / 2}%`, "--w": p[n] }) as CSSProperties;
  const rise = (d: number) => (reduce ? {} : { initial: { y: 90, opacity: 0 }, animate: { y: 0, opacity: 1 }, transition: { type: "spring", stiffness: 210, damping: 20, delay: d } }) as object;
  return (
    <div className="sd" data-status={i.status.toLowerCase()}>
      <Link to="/swap" className="jb-back" aria-label="Swaps">
        <Icon name="arrow" size={24} weight="bold" />
      </Link>
      <header className="sd-top">
        <h1>
          <span className="sr-only">Swap {id}: </span>
          {extra > 0n ? <>+{units(extra, 2)}</> : units(had, 2)} <small>{tout}</small>
        </h1>
        <p>{done ? "Extra" : i.status === "Open" ? (left ? `${left} seconds left` : "Bidding closed") : WORD[i.status] ?? i.status}</p>
      </header>
      <div className="sd-row">
        <div className="sd-people">
          <div className="sd-who sd-coin" style={at(0)}>
            <motion.div {...rise(0)}>
              <img src="/art/coin.webp" alt="" width={320} height={280} />
              <b>
                {units(i.amountIn, 2)} <small>{tin}</small>
              </b>
            </motion.div>
            <p>
              <span>{done ? "Had to beat" : "Floor"}</span>
              <strong>{units(had, 2)}</strong>
            </p>
          </div>
          {extra > 0n ? (
            <>
              <div className="sd-who sd-trader" style={at(1)}>
                <motion.img {...rise(0.2)} src={trader.src} alt="" width={trader.w} height={trader.h} />
                <p>
                  <span>{ava ? "Ava" : "Trader"}</span>
                  <strong>+{units(extra - cut, 2)}</strong>
                </p>
              </div>
              <div className="sd-who sd-solver" style={at(2)}>
                <motion.img {...rise(0.32)} src={solver.src} alt="" width={solver.w} height={solver.h} />
                <p>
                  <span>{s?.name ?? "Solver"}</span>
                  <strong>+{units(cut, 2)}</strong>
                  {s ? s.team ? <TeamRun /> : <b className="chip chip-team">outside</b> : null}
                </p>
              </div>
            </>
          ) : null}
        </div>
        <Stick parts={p} total={Number(top) || 1} label={`Had to beat ${units(had, 2)} ${tout}. Trader's extra ${units(extra - cut, 2)}. Solver's cut ${units(cut, 2)}.`} />
      </div>
      <div className="sd-act">
        <Drawer label={`${f.data.bids.length} ${f.data.bids.length === 1 ? "bid" : "bids"}`} title="Bids">
          <Bids f={f.data} />
        </Drawer>
        <Drawer label="On chain" title={`Swap ${id}`}>
          <OnChain f={f.data} />
        </Drawer>
      </div>
    </div>
  );
}
