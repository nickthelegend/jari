/** The wallet: a testnet key this browser made. It opens on what you have, the seats you hold and the limits still open. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Panel } from "./Drawer";
import { Copy, Icon } from "./primitives";
import { Chair } from "./Seat";
import { clock, short, units, usd } from "../data/format";
import { addrUrl } from "../data/recorded";
import { errText } from "../data/chain";
import { left, loadPlans, nowSecs, refreshLimits, refreshSubs, refreshWallet, seatEnds, sharedBy, takeBack, takeBackAlone, useSeat, wallet, type Limit } from "../data/seat";
import { runs, useGains } from "../data/gain";
import { agentOfPlan, workId, type Sub } from "@jari/sdk";
import { rowOfPlan, useNodes } from "../data/nodes";
import { rowPath } from "../data/search";
import { nameAt, traderPath, useTraders } from "../data/traders";
import { PART } from "../data/splits";

function OpenLimit({ l }: { l: Limit }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    await job().catch((e) => setError(errText(e)));
    setBusy(false);
  };
  const wait = l.closingAt ? l.closingAt - nowSecs() : 0;
  return (
    <li>
      <span>
        {usd(left(l), 3)} of {usd(l.deposit, 2)} USDC left
      </span>
      {l.closingAt ? (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || wait > 0} onClick={() => void run(() => takeBackAlone(l.channel))}>
          {wait > 0 ? `Back in ${clock(wait)}` : "Take back"}
        </button>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => (error ? takeBackAlone(l.channel) : takeBack(l.channel)))}>
          {busy ? "Sending" : error ? "Take it back without them" : "Take back"}
        </button>
      )}
      {error ? (
        <p className="j-warn" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function SeatLink({ sub, close }: { sub: Sub; close: () => void }) {
  const seat = useSeat();
  const row = rowOfPlan(useNodes(), sub.plan, sub.provider);
  const plan = seat.plans[String(sub.plan)];
  const title = plan?.name ?? `Plan ${sub.plan}`;
  const name = agentOfPlan(title);
  const split = sharedBy(seat, sub);
  const trader = useTraders(sub.provider).traders.find((t) => t.ref.owner === sub.provider && t.name === name && !t.again);
  const to = row ? rowPath(row) : trader ? traderPath(trader) : name ? `/agents/${sub.provider}/${workId(sub.provider, name)}` : `/my-agent?owner=${sub.provider}`;
  return <Link to={to} onClick={close}>{title}{split ? `, ${PART[split.seats]}` : null}</Link>;
}
function GainLink({ rental, close }: { rental: { owner: string; n: number }; close: () => void }) {
  const trader = useTraders(rental.owner).traders.find((t) => t.ref.owner === rental.owner && t.ref.n === rental.n);
  return <Link to={trader ? traderPath(trader) : `/my-agent?owner=${rental.owner}`} onClick={close}>{nameAt(rental)}, no gain, no rent</Link>;
}

export function WalletButton() {
  const seat = useSeat();
  const [open, setOpen] = useState(false);
  const me = wallet().publicKey();
  useEffect(() => void refreshWallet(), []);
  useEffect(() => {
    if (!open) return;
    void refreshWallet();
    void refreshSubs().catch(() => {});
    void refreshLimits().catch(() => {});
  }, [open]);
  const held = (seat.subs ?? []).filter((s) => seatEnds(s) > nowSecs());
  const plans = held.map((s) => String(s.plan)).join();
  useEffect(() => void (open && plans && loadPlans(plans.split(",")).catch(() => {})), [open, plans]);
  const gains = useGains().filter((m) => runs(m));
  const limits = seat.limits.filter((l) => !l.closed);
  return (
    <>
      <button type="button" className="j-wallet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="wallet" size={20} />
        {seat.usdc === null ? "Wallet" : `${usd(seat.usdc, 2)} USDC`}
      </button>
      <Panel title="Wallet" open={open} onClose={() => setOpen(false)}>
        <Chair who="you" />
        <div className="j-purse">
          <b>{seat.usdc === null ? "0" : usd(seat.usdc, 3)}</b>
          <span>test USDC</span>
        </div>
        <p className="j-purse-a">
          <a className="mono" href={addrUrl(me)} target="_blank" rel="noreferrer" title={me}>
            {short(me, 6, 6)}
          </a>
          <Copy text={me} label="Copy your address" />
          <span>{seat.xlm === null || seat.xlm === 0n ? "Test money arrives automatically when you pay." : `${units(seat.xlm, 0)} XLM for fees`}</span>
        </p>
        <p className="j-fine">Made by this browser and kept in it.</p>
        {held.length || gains.length ? (
          <section>
            <h3>Seats</h3>
            <ul className="j-purse-l">
              {held.map((s) => (
                <li key={String(s.id)}>
                  <SeatLink sub={s} close={() => setOpen(false)} />
                  <span>{clock(seatEnds(s) - nowSecs())}</span>
                </li>
              ))}
              {gains.map(({ rental: g }) => (
                <li key={`gain${g.k}`}>
                  <GainLink rental={g} close={() => setOpen(false)} />
                  <span>{clock(g.endsAt - nowSecs())}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {limits.length ? (
          <section>
            <h3>Limits</h3>
            <ul className="j-purse-l">
              {limits.map((l) => (
                <OpenLimit key={l.channel} l={l} />
              ))}
            </ul>
          </section>
        ) : null}
        {seat.usdc === null && !limits.length ? (
          <Link to="/agents" className="btn btn-primary" onClick={() => setOpen(false)}>
            Ask an agent
          </Link>
        ) : null}
      </Panel>
    </>
  );
}
