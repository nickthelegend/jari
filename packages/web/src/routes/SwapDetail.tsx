/** /swap/:id: the coin's two halves have met. The rails out of its rim compare what came back with the market price and the solver's fee. */
import { useMemo, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useParams } from "react-router";
import { sha256Hex } from "@pumasi/sdk";
import { intentFull, latestLedger, useChain, type IntentFull } from "../data/chain";
import { receiptFrom } from "../data/derive";
import { STRANGER_DARK, bustOf } from "../ui/art";
import { Broken } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Rail, part } from "../ui/Rail";
import { Standing } from "../ui/Standing";
import { TxLines } from "../ui/TxLines";
import { Addr, Avatar, Copy, Icon, TeamRun, TxLink } from "../ui/primitives";
import { useSolvers } from "../ui/Solver";
import { bps, exact, units } from "../data/format";
import { PAIR_CHECKS, REC_INTENTS, D, contractUrl, quoteText, tokenName } from "../data/recorded";
import { Half, fit, reasonOf } from "./Swap";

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
        <Link to="/swap" className={`btn btn-xl ${missing ? "btn-primary" : "btn-outline"}`}>
          Swaps
        </Link>
      </Broken>
    );
  const ref = f.data?.intent;
  const [tin, tout] = ref ? [tokenName(ref.tokenIn), tokenName(ref.tokenOut)] : ["", ""];
  const done = !!ref && ref.status === "Settled" && ref.reference > 0n;
  const open = ref?.status === "Open";
  const best = (f.data?.bids ?? []).reduce((m, b) => (b.promisedOut > m ? b.promisedOut : m), 0n);
  const market = !ref ? 0n : done ? ref.reference : ref.signedMin;
  // an open swap shows the best promise so far, split the way the contract would split it
  const promised = open && best > market ? best : 0n;
  const fee = done ? ref!.solverOut : ((promised > market ? promised - market : 0n) * BigInt(ref?.solverBps ?? 0)) / 10_000n;
  const got = done ? ref!.userOut : promised - fee;
  const s = ref?.winner ? of(ref.winner) : null;
  const who = s?.name ?? "Solver";
  const bust = (s && bustOf(s.name)) ?? STRANGER_DARK;
  const left = open && led.status === "ok" ? Math.max(0, ref!.bidUntil - led.data) * 5 : null;
  const whole = got > market ? got : market;
  const join = (x: number) => (reduce ? {} : { initial: { x }, animate: { x: 0 }, transition: { type: "spring", stiffness: 260, damping: 22 } }) as object;
  return (
    <div className="sd" data-status={ref?.status.toLowerCase() ?? "wait"} aria-busy={!ref}>
      <Link to="/swap" className="jb-back" aria-label="Swaps">
        <Icon name="arrow" size={24} weight="bold" />
      </Link>
      <div className="sd-coin">
        <motion.div className="sw-half sw-in" {...join(-150)}>
          <Half side="l" upright />
          <span className="sw-k">Sold</span>
          <b style={fit(ref ? units(ref.amountIn, 2) : "0")}>{ref ? units(ref.amountIn, 2) : null}</b>
          <span className="sw-t">{tin}</span>
        </motion.div>
        <motion.div className="sw-half sw-out" {...join(150)}>
          <Half side="r" upright />
          <span className="sw-k">{done || !ref ? "Got" : open ? "Best bid" : "Got"}</span>
          <b style={fit(units(got, 2))}>{ref ? units(got, 2) : null}</b>
          <span className="sw-t">{tout}</span>
        </motion.div>
      </div>
      {ref ? (
        <div className="sd-tell">
          <h1>
            <span className="sr-only">Swap {id}: </span>
            {got > market ? <>+{units(got - market, 2)}</> : (WORD[ref.status] ?? ref.status)}
          </h1>
          <p>{open ? (left ? `${left} seconds left to bid` : "Bidding closed") : got > market ? `${tout} above the market price` : `${units(ref.amountIn, 2)} ${tin} went back`}</p>
          <ul className="sd-rails">
            {got > 0n ? (
              <li>
                <span>
                  {open ? "Best bid" : "Got"} <b>{units(got, 2)}</b>
                </span>
                <Rail kind="white" share={part(got, whole)} />
              </li>
            ) : null}
            <li>
              <span>
                {done ? "Market price" : "Lowest accepted"} <b>{units(market, 2)}</b>
              </span>
              <Rail kind="chrome" share={part(market, whole)} i={1} />
            </li>
            {fee > 0n ? (
              <li>
                <span>
                  Solver's fee <b>{units(fee, 2)}</b>
                </span>
                <Rail kind="chrome" share={part(fee, whole)} i={2} />
              </li>
            ) : null}
          </ul>
          <div className="sd-act">
            <Drawer label={`${f.data!.bids.length} ${f.data!.bids.length === 1 ? "bid" : "bids"}`} title="Bids">
              <Bids f={f.data!} />
            </Drawer>
            <Drawer label="On chain" title={`Swap ${id}`}>
              <OnChain f={f.data!} />
            </Drawer>
          </div>
        </div>
      ) : (
        <p className="sr-only" role="status">
          Reading the swap
        </p>
      )}
      {s ? (
        <figure className="sd-who">
          <figcaption>
            {who} {s.team ? <TeamRun /> : <span className="chip chip-team">outside</span>}
          </figcaption>
          <Standing bust={bust} />
        </figure>
      ) : null}
    </div>
  );
}
