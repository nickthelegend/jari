/** /jobs: every job as the paper it left behind. White was paid, black was refused, grey ran out of time. */
import { useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Link, useLocation } from "react-router";
import type { Purchase, Task } from "@pumasi/sdk";
import { P, purchases, tasks, useChain, type Job } from "../data/chain";
import { MARK_WORD, markOf, wall, type Mark, type Sheet } from "../data/wall";
import { Avatar, Icon } from "../ui/primitives";
import { Broken } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Drawn, Parts, paperLabel } from "../ui/Sheet";
import { short, units, unixDate } from "../data/format";
import { contractUrl, nameOf, tokenName } from "../data/recorded";

/** Jobs are paid in whichever token the buyer locked, so a total is one amount per token. */
function byToken(list: Job[], f: (j: Job) => bigint) {
  const m = new Map<string, bigint>();
  for (const j of list) m.set(j.token, (m.get(j.token) ?? 0n) + f(j));
  return [...m].filter(([, v]) => v > 0n).map(([t, v]) => [units(v, 2), tokenName(t)] as const);
}

const Amount = ({ v, token }: { v: bigint; token: string }) => (
  <span className="tile-amt">
    {units(v, 2)} <i>{tokenName(token)}</i>
  </span>
);

const spring = { type: "spring", stiffness: 380, damping: 36 } as const;
function Tile({ children, i, big = false }: { children: ReactNode; i: number; big?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <motion.li className={big ? "wall-big" : undefined} layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0 } }} transition={reduce ? { duration: 0 } : { ...spring, delay: Math.min(i, 14) * 0.018 }}>
      {children}
    </motion.li>
  );
}

export function PaperTile({ s, still = false, big = false }: { s: Sheet; still?: boolean; big?: boolean }) {
  const mark = markOf(s.job);
  const id = s.job.id.toString();
  const reduce = useReducedMotion();
  return (
    <Link to={mark === "open" && s.byContract ? `/app?job=${id}` : `/jobs/${id}`} className="tile" data-mark={mark} aria-label={paperLabel(s)}>
      <motion.span layoutId={reduce || still ? undefined : `paper-${id}`} className="tile-back" aria-hidden="true" />
      <Amount v={s.job.total} token={s.job.token} />
      {s.task && s.answer ? <Drawn task={s.task} answer={s.answer} verdict={s.verdict} big={big} /> : s.byContract ? null : <Parts job={s.job} />}
      <span className="tile-mark">{MARK_WORD[mark]}</span>
    </Link>
  );
}

/** A bounty: one reward, everyone who tried for it, and the one who got it. */
const TRY: Record<string, string> = { WorkerWon: "Won", OwnerWon: "Lost" };
function BountyTile({ t }: { t: Task }) {
  return (
    <Drawer
      className={`tile ${t.status === "Cancelled" ? "tile-off" : ""}`}
      title={`Bounty ${t.id}`}
      label={
        <>
          <Amount v={t.reward} token={t.token} />
          <span className="tile-subs">
            {t.subs.map((s, i) => (
              <span key={i}>
                <Avatar name={nameOf(s.worker) ?? s.worker} size={64} /> {TRY[s.status] ?? s.status}
              </span>
            ))}
          </span>
          <span className="tile-mark">{t.status}</span>
        </>
      }
    >
      <Facts
        rows={[
          ["Reward", `${units(t.reward, 7)} ${tokenName(t.token)}`],
          ["Status", t.status],
          ["Arbiter", nameOf(t.arbiter) ?? short(t.arbiter)],
          ["Owner", nameOf(t.owner) ?? short(t.owner)],
          ["Jobs passed to enter", String(t.minPassed)],
          ["Deposit after free tries", `${units(t.deposit, 7)} ${tokenName(t.token)}`],
          ["Free tries", String(t.freeSubmissions)],
          ["Posted", unixDate(t.createdAt)],
          ["Closes", unixDate(t.deadline)],
        ]}
      />
      <ul className="lines">
        {t.subs.map((s, i) => (
          <li key={i}>
            <span>{nameOf(s.worker) ?? short(s.worker)}</span>
            <span>{unixDate(s.at)}</span>
            <strong>{TRY[s.status] ?? s.status}</strong>
          </li>
        ))}
      </ul>
      <a className="btn btn-outline" href={contractUrl(P.escrow.id)} target="_blank" rel="noreferrer">
        Contract <Icon name="ext" size={16} />
      </a>
    </Drawer>
  );
}

/** A sealed result: the money moves only when the key to open it lands on chain. */
function ResultTile({ p }: { p: Purchase }) {
  const who = nameOf(p.provider) ?? short(p.provider);
  return (
    <Drawer
      className="tile"
      title={`Sealed result ${p.id}`}
      label={
        <>
          <Amount v={p.amount} token={p.token} />
          <span className="tile-key">{p.key ? <b className="mono">{p.key.slice(0, 32).match(/.{8}/g)!.join(" ")}</b> : <Icon name="lock" size={72} />}</span>
          <span className="tile-mark">{p.status}</span>
        </>
      }
    >
      <Facts
        rows={[
          ["Amount", `${units(p.amount, 7)} ${tokenName(p.token)}`],
          ["Status", p.status],
          ["Seller", who],
          ["Buyer", nameOf(p.buyer) ?? short(p.buyer)],
          ["Key on chain", p.key ?? "Not revealed"],
          ["Sealed file", p.ctHash],
          ["Bought", unixDate(p.createdAt)],
          ["Expires", unixDate(p.expiry)],
        ]}
      />
      <a className="btn btn-outline" href={contractUrl(P.escrow.id)} target="_blank" rel="noreferrer">
        Contract <Icon name="ext" size={16} />
      </a>
    </Drawer>
  );
}

type Tab = "all" | Mark | "bounties" | "results";
const FIRST = 13;
export function Jobs() {
  const q = useChain("wall", wall);
  const tq = useChain("tasks", tasks);
  const pq = useChain("purchases", purchases);
  const from = new URLSearchParams(useLocation().search).get("show") as Tab | null;
  const [tab, setTab] = useState<Tab>(from ?? "all");
  const [all, setAll] = useState(false);
  const sheets = useMemo(() => q.data ?? [], [q.data]);
  const count = (m: Mark) => sheets.filter((s) => markOf(s.job) === m).length;
  const list = tab === "all" ? sheets : sheets.filter((s) => markOf(s.job) === tab);
  const shown = all ? list : list.slice(0, FIRST);
  const jobsTab = tab !== "bounties" && tab !== "results";
  const side = tab === "bounties" ? tq : tab === "results" ? pq : q;
  const TABS: [Tab, string, number | undefined][] = [
    ["all", "All", q.data && sheets.length],
    ["paid", "Paid", q.data && count("paid")],
    ["refused", "Refused", q.data && count("refused")],
    ["open", "Open", q.data && count("open")],
    ["expired", "Expired", q.data && count("expired") + count("late")],
    ["bounties", "Bounties", tq.data?.length],
    ["results", "Sealed", pq.data?.length],
  ];
  const js = sheets.map((s) => s.job);
  const totals = [
    ["Paid out", byToken(js, (j) => j.released)],
    ["Sent back", byToken(js, (j) => j.refunded)],
    ["Checkers", byToken(js, (j) => j.feesPaid)],
  ] as const;
  return (
    <div className="wall-page">
      <h1 className="sr-only">Jobs</h1>
      <div className="wall-tabs" role="group" aria-label="Show">
        {TABS.map(([id, label, n]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={(e) => (setTab(id), setAll(false), e.currentTarget.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }))}>
            {tab === id ? <motion.span layoutId="wall-tab" className="wall-on" transition={spring} /> : null}
            {label} <b>{n ?? ""}</b>
          </button>
        ))}
      </div>
      {side.status === "error" ? (
        <Broken error={side.error} retry={side.retry} />
      ) : (
        <ul className="wall" data-few={side.status === "ok" && (jobsTab ? list.length : (side.data as unknown[]).length) < 3 ? "" : undefined} aria-busy={side.status === "loading"} aria-label={TABS.find((t) => t[0] === tab)![1]}>
          <li className="wall-post">
            <Link to="/app" className="tile" data-mark="blank">
              <Icon name="plus" size={120} />
              <span className="tile-go">Post a job</span>
            </Link>
          </li>
          {side.status === "loading" ? Array.from({ length: 14 }, (_, i) => <li key={i} className="tile" data-mark="wait" style={{ animationDelay: `${i * 70}ms` }} />) : null}
          <AnimatePresence initial={false} mode="popLayout">
            {jobsTab ? shown.map((s, i) => <Tile key={s.job.id.toString()} i={i} big={!i && shown.length > 2}><PaperTile s={s} big={!i && shown.length > 2} /></Tile>) : null}
            {tab === "bounties" ? tq.data?.map((t, i) => <Tile key={`t${t.id}`} i={i}><BountyTile t={t} /></Tile>) : null}
            {tab === "results" ? pq.data?.map((p, i) => <Tile key={`p${p.id}`} i={i}><ResultTile p={p} /></Tile>) : null}
          </AnimatePresence>
          {jobsTab && side.status === "ok" ? (
            <li className="wall-ava">
              <Link to="/app?prompt=Open%20a%20schema-verified%20research%20job%20with%20the%20cheapest%20provider" className="tile" data-mark="ava">
                <img src="/art/av-ava-lg.webp" alt="" width={421} height={742} loading="lazy" />
                <span className="tile-go">Ask Ava</span>
              </Link>
            </li>
          ) : null}
        </ul>
      )}
      {jobsTab && list.length > shown.length ? (
        <div className="wall-more">
          <button type="button" className="btn btn-primary btn-xl" onClick={() => setAll(true)}>
            All {list.length}
          </button>
        </div>
      ) : null}
      {jobsTab && q.data ? (
        <dl className="wall-sums wrap">
          {totals.map(([label, sums]) => (
            <div key={label}>
              <dt>{label}</dt>
              {sums.map(([v, t]) => (
                <dd key={t}>
                  {v} <i>{t}</i>
                </dd>
              ))}
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
