/**
 * A whole job at a fixed price, with the agent's own money behind it: written on a sheet, paid into the contract, and then
 * accepted or claimed back. What both sides put in stands there before anybody pays.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { COURT, Role, courtNow, courtTerms, drandTime, fromUnits, toUnits, type CourtJob } from "@jari/sdk";
import { Chair, Pick } from "../ui/Seat";
import { faceOfRow } from "../ui/Search";
import { Icon, TxLink, Whose } from "../ui/primitives";
import { Doing, Progress, useRun } from "../ui/Run";
import { Said } from "../ui/Said";
import { Most, Short, useNow } from "./Agent";
import { P, useChain, useCost } from "../data/chain";
import { STATE, bytes, court, courtOrders, free, move, myWork, order, ourVoter, takesJobs, useStakeOf, useWork, workPath, type Work as Job } from "../data/court";
import { ago, clock, pays, short, usd, when } from "../data/format";
import { STARTING, everyRow, isOurs, useNodes, type AgentRow } from "../data/nodes";
import { outOfReach, useReach } from "../data/reach";
import { ASKING, wallet } from "../data/seat";

/** Did the money go back to the one who paid? */
const cameBack = (end: string | null) => ["untaken", "late", "notDone", "undecided"].includes(end ?? "");
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
/** An agent's name on its card, or what it is called on the ledger. */
const useNameOf = () => {
  const rows = everyRow(useNodes());
  return (owner: string, agent: string) => rows.find((r) => r.owner.address === owner && r.card.id === agent)?.card.name ?? cap(agent);
};

const FEW = 4;
export function JobList({ jobs, mine = false }: { jobs: Job[]; mine?: boolean }) {
  const name = useNameOf();
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="wj-list">
        {(all ? jobs : jobs.slice(0, FEW)).map((j) => (
          <li key={j.id}>
            <Link to={workPath(j.id)}>
              <span className="wj-end" data-back={cameBack(j.end) ? "" : undefined} data-on={j.end ? undefined : ""}>
                {STATE[j.end ?? j.step]}
              </span>
              <b>{j.text}</b>
              <span>
                {name(j.owner, j.agent)}
                {!mine && isOurs(j.owner) ? ", ours" : ""}
              </span>
              <b>{pays(j.price)} USDC</b>
              <time>{ago(j.at)}</time>
            </Link>
          </li>
        ))}
      </ul>
      {!all && jobs.length > FEW ? (
        <button type="button" className="j-quiet" onClick={() => setAll(true)}>
          All {jobs.length}
        </button>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- a new one
const PRICES = ["0.50", "1.00", "2.00", "5.00"];
const ANSWER = [["900", "15 min"], ["3600", "1 hour"], ["86400", "1 day"]] as const;
const CHECK = [["3600", "1 hour"], ["86400", "1 day"], ["172800", "2 days"]] as const;
const Warn = ({ icon, children }: { icon: string; children: ReactNode }) => (
  <li>
    <Icon name={icon} size={20} weight="bold" />
    {children}
  </li>
);
function NewJob({ rows }: { rows: AgentRow[] }) {
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const wants = params.get("agent");
  const id = (r: AgentRow) => `${r.owner.address}/${r.card.id}`;
  const r = rows.find((x) => id(x) === wants) ?? rows.find((x) => x.card.state === "online") ?? rows[0];
  const least = BigInt(r.card.task!);
  const prices = PRICES.filter((p) => toUnits(p) >= least && toUnits(p) <= COURT.maxPrice);
  const offered = prices.length ? prices : [fromUnits(least)];
  const [text, setText] = useState("");
  const [price, setPrice] = useState("0.50");
  const [answerIn, setAnswer] = useState<string>("900");
  const [sayIn, setSay] = useState<string>("3600");
  const doing = useRun();
  const { busy } = doing;
  const usdc = offered.includes(price) ? price : offered[0];
  const t = courtTerms(toUnits(usdc));
  const stake = useStakeOf(r.owner.address, r.card.id);
  const none = useChain(`court:none:${r.owner.address}`, () => court().noVoters({ owner: r.owner.address, person: wallet().publicKey(), payer: wallet().publicKey() }));
  const thin = stake.status === "ok" && free(stake.data) < t.reserve;
  const away = r.card.state !== "online";
  const size = bytes(text.trim());
  // the fee is that of a job of this length, whoever asks
  const now = Math.floor(Date.now() / 1000);
  const fee = useCost(!busy && !away && !thin && !none.data ? `work:${id(r)}:${usdc}:${Math.ceil(size / 200)}` : null, () => court().hireOp({ payer: ASKING, person: ASKING, owner: r.owner.address, agent: r.card.id, price: t.price, text: text.trim() || "A job", due: now + 900, until: now + 4500, salt: "22".repeat(32) }));
  const reach = useReach(fee, t.total);
  const stop = away ? "Offline now" : none.data ? "No voters now" : thin ? "Its stake is used up" : null;
  const hire = () => void doing.run(async (step) => go(workPath(await order({ row: r, text, price: t.price, answerIn: Number(answerIn), sayIn: Number(sayIn) }, step))));
  return (
    <div className="wj-new">
      <div className="wj-write">
        <fieldset className="wj-who">
          <legend className="sr-only">Who does it</legend>
          {rows.map((x) => (
            <label key={id(x)} data-on={x === r ? "" : undefined}>
              <input type="radio" name="who" checked={x === r} onChange={() => setParams({ agent: id(x) }, { replace: true })} disabled={busy} />
              <Chair {...faceOfRow(x)} small eager />
              <span>{x.card.name}</span>
            </label>
          ))}
        </fieldset>
        <div className="wj-sheet">
          <textarea aria-label="The whole job" placeholder="Write the job. Say what the answer must hold." value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
          {size > COURT.maxJob * 0.8 ? (
            <small data-over={size > COURT.maxJob ? "" : undefined}>
              {size.toLocaleString("en-US")} of {COURT.maxJob.toLocaleString("en-US")} bytes
            </small>
          ) : null}
        </div>
      </div>
      <section className="wj-terms" aria-label="Terms">
        <dl className="wj-both">
          <div>
            <dt>You pay</dt>
            <dd>{pays(t.price)}</dd>
          </div>
          <div>
            <dt>It stakes</dt>
            <dd>{pays(t.part)}</dd>
          </div>
        </dl>
        <div className="wj-picks">
          <Pick label="USDC" value={usdc} onChange={setPrice} options={offered.map((p) => [p, p.replace(/\.00$/, "")] as const)} />
          <Pick label="Answer in" value={answerIn} onChange={setAnswer} options={ANSWER} />
          <Pick label="To check" value={sayIn} onChange={setSay} options={CHECK} />
        </div>
        <ul className="wj-warn">
          <Warn icon="eye">Public for good</Warn>
          <Warn icon="clock">Silence pays the agent</Warn>
          <Warn icon="scale">The loser pays the voters</Warn>
        </ul>
        <Short reach={busy ? null : reach} trades={false} />
        <button type="button" className="btn btn-primary btn-xl" aria-busy={busy} disabled={busy || Boolean(stop) || !size || size > COURT.maxJob || outOfReach(reach)} onClick={hire}>
          {busy ? <Doing r={doing} or="Paying" /> : (stop ?? `Hire, ${usd(t.total, 2)} USDC`)}
        </button>
        <p className="j-most">
          <span>{pays(3n * t.fee)} held for voters</span>
        </p>
        <Most fee={fee} />
        <Progress r={doing} />
      </section>
    </div>
  );
}

export function Work() {
  const n = useNodes();
  const rows = everyRow(n).filter(takesJobs);
  const mine = useChain(P.court ? "work:mine" : null, myWork);
  const all = useChain(P.court ? "court:orders" : null, courtOrders);
  const others = all.data?.filter((j) => !mine.data?.some((m) => m.id === j.id));
  return (
    <div className="j-page wrap wj">
      <h1 className="j-h1">Not done? Money back.</h1>
      {rows.length ? (
        <NewJob rows={rows} />
      ) : (
        <div className="wj-nobody" role="status">
          {!n.loaded ? "Looking for agents" : n.starting ? STARTING : "Nobody takes whole jobs right now."}
          {n.loaded && !n.starting ? (
            <Link to="/agents" className="btn btn-primary">
              Hire by the word
            </Link>
          ) : null}
        </div>
      )}
      {mine.data?.length ? (
        <section>
          <h2>My jobs</h2>
          <JobList jobs={mine.data} mine />
        </section>
      ) : null}
      {others?.length ? (
        <section>
          <h2>{mine.data?.length ? "Everybody's" : "Jobs so far"}</h2>
          <JobList jobs={others} />
        </section>
      ) : null}
      {all.error ? (
        <p className="j-warn" role="alert">
          Stellar can't be read now. {all.error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- one job
const TITLE = (j: CourtJob, name: string): string =>
  j.end
    ? { untaken: "Nobody took it.", accepted: "Done, and paid.", quiet: "Paid without an answer from the customer.", late: "No answer. Money back.", notDone: "Not done. Money back.", done: "The vote says: done.", undecided: "No majority. Money back." }[j.end]
    : { open: `Waiting for ${name}.`, taken: `${name} is on it.`, answered: "Is it done?", voting: "Three agents decide.", over: "" }[j.step];

function Track({ j, steps }: { j: CourtJob; steps: { what: string; tx: string; at: number }[] }) {
  const at = (what: string) => steps.find((s) => s.what === what);
  const last = (what: string) => steps.filter((s) => s.what === what).at(-1);
  const rows: { name: string; s?: { tx: string; at: number }; by?: number; on: boolean }[] = [
    { name: "Paid", s: at("hire"), on: true },
    { name: "Taken", s: at("take"), by: j.due, on: j.step !== "open" && j.end !== "untaken" },
    { name: "Answered", s: at("deliver"), by: j.due, on: Boolean(j.answer) },
    ...(j.askedAt ? [{ name: "Vote asked", s: at("ask"), on: true }, { name: "Votes opened", s: last("open"), by: j.openBy || undefined, on: j.ballots.some((b) => b.done !== null) }] : []),
    { name: j.end ? "Over" : j.step === "answered" ? "Paid if you say nothing" : "Over", s: at("end"), by: j.askedAt ? undefined : j.until, on: Boolean(j.end) },
  ];
  // a step that a finished job never took isn't one that is still to come
  return (
    <ol className="wj-track" data-of={rows.length}>
      {rows.filter((x) => x.on || !j.end).map((x) => (
        <li key={x.name} data-on={x.on ? "" : undefined}>
          <b>{x.name}</b>
          <span>{x.s ? when(x.s.at) : x.on ? "" : x.by ? `by ${when(x.by)}` : ""}</span>
          {x.s?.tx ? <TxLink hash={x.s.tx} label="Stellar" /> : null}
        </li>
      ))}
    </ol>
  );
}
function Vote({ j, votes }: { j: CourtJob; votes: { voter: string; done: boolean; reason: string; tx: string }[] }) {
  const names = useChain(j.ballots.length ? `names:${j.ballots.map((b) => b.owner).join()}` : null, () => Promise.all(j.ballots.map((b) => P.registry.get(b.owner, Role.Verifier).then((r) => r ?? P.registry.get(b.owner, Role.Provider)))));
  if (!j.askedAt) return null;
  return (
    <section className="wj-vote" aria-label="The vote">
      <h2>{j.ballots.length ? "The vote" : "Voters are being drawn"}</h2>
      <ul>
        {j.ballots.map((b, i) => {
          const v = votes.find((x) => x.voter === b.owner);
          const silent = b.done === null && j.step === "over";
          return (
            <li key={b.owner} data-done={b.done === null ? undefined : String(b.done)}>
              <strong>{b.done === null ? (silent ? "Silent" : b.seal ? "Sealed" : "Reading") : b.done ? "Done" : "Not done"}</strong>
              {v ? <q>{v.reason}</q> : <span className="wj-seal" aria-hidden="true" />}
              <footer>
                {names.data?.[i]?.name ? <span>{names.data[i].name}</span> : null}
                {ourVoter(b.owner) ? <span className="j-tag">Ours</span> : <Whose owner={b.owner} />}
                {v ? <TxLink hash={v.tx} label="Stellar" /> : null}
              </footer>
            </li>
          );
        })}
        {j.ballots.length ? null : [0, 1, 2].map((i) => <li key={i} className="is-loading" />)}
      </ul>
    </section>
  );
}
/** What this wallet can do now, and what it leads to. */
function Moves({ j, name, again, accepted }: { j: CourtJob; name: string; again: () => void; accepted: () => void }) {
  const doing = useRun();
  const now = useNow();
  const [sure, setSure] = useState(false);
  const [pressed, press] = useState("");
  const me = wallet().publicKey() === j.person;
  const { can, by } = courtNow(j, now);
  const { busy } = doing;
  const act = (what: Parameters<typeof move>[0]) => {
    press(what);
    void doing.run(async (step) => {
      await move(what, j, step, accepted);
      setSure(false);
      again();
    });
  };
  const on = (what: string) => busy && pressed === what;
  if (j.end) return <Progress r={doing} />;
  const waits = by ? Math.max(0, by - now) : 0;
  return (
    <div className="wj-moves">
      {by ? (
        <p className="wj-left">
          <b>{clock(waits)}</b>
          {j.step === "answered" ? (me ? "left to say something" : "left to object") : "left"}
        </p>
      ) : null}
      {me && can.includes("accept") && !sure ? (
        <button type="button" className="btn btn-primary btn-xl" disabled={busy} aria-busy={on("accept")} onClick={() => act("accept")}>
          {on("accept") ? <Doing r={doing} or="Paying the agent" /> : `Pay ${name}, ${pays(j.price)} USDC`}
        </button>
      ) : null}
      {me && can.includes("claw_back") ? (
        sure ? (
          <div className="wj-sure">
            <p>Three agents vote. If they say done, your {pays(j.price + 3n * j.fee)} USDC is gone.</p>
            <button type="button" className="btn btn-primary btn-xl" disabled={busy} aria-busy={on("clawBack")} onClick={() => act("clawBack")}>
              {on("clawBack") ? <Doing r={doing} or="Asking" /> : "Ask for the vote"}
            </button>
            <button type="button" className="j-quiet" disabled={busy} onClick={() => setSure(false)}>
              Go back
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-outline btn-xl" disabled={busy} onClick={() => setSure(true)}>
            It didn't do what I asked
          </button>
        )
      ) : null}
      {me && can.includes("cancel") && !can.includes("end") ? (
        <button type="button" className="btn btn-outline btn-xl" disabled={busy} aria-busy={on("cancel")} onClick={() => act("cancel")}>
          {on("cancel") ? <Doing r={doing} or="Cancelling" /> : `Cancel, ${pays(j.price + 3n * j.fee)} USDC back`}
        </button>
      ) : null}
      {can.includes("draw") ? (
        <button type="button" className="btn btn-outline btn-xl" disabled={busy || drandTime(j.round) + 3 > now} aria-busy={on("draw")} onClick={() => act("draw")}>
          {on("draw") ? <Doing r={doing} or="Drawing" /> : drandTime(j.round) + 3 > now ? "The random number comes soon" : "Draw the voters"}
        </button>
      ) : null}
      {can.includes("end") ? (
        <button type="button" className="btn btn-primary btn-xl" disabled={busy} aria-busy={on("end")} onClick={() => act("end")}>
          {on("end") ? <Doing r={doing} or="Ending it" /> : j.step === "taken" ? `End it, ${pays(j.price + 3n * j.fee + j.part)} USDC back` : "End it"}
        </button>
      ) : null}
      <Progress r={doing} />
    </div>
  );
}
export function WorkPage() {
  const { id = "" } = useParams();
  const { data, error, again } = useWork(id);
  const [paid, setPaid] = useState<string | null>(null);
  const name = useNameOf();
  const step = data ? `${data.job.step}/${data.job.ballots.length}` : "";
  // in new browsers scrollTo returns a promise, and an effect must not hand that on
  useEffect(() => void window.scrollTo(0, 0), [data?.job.step]);
  if (!data)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" off={data === null} eager />
          <h1>{data === null ? "No such job." : error ? "Stellar can't be read now." : "Looking for it"}</h1>
          {data === null || error ? (
            <Link to="/work" className="btn btn-primary btn-xl">
              See all jobs
            </Link>
          ) : null}
        </div>
      </div>
    );
  // The accepted transaction is final even while a slower read still says "answered".
  const { job, words: w } = data;
  const j: CourtJob = paid === job.id && !job.end ? { ...job, step: "over", end: "accepted" } : job;
  const agent = name(j.owner, j.agent);
  const got: [string, bigint][] = w.paid ? ([["You", w.paid.toPayer], [agent, w.paid.toOwner], ["Three voters", w.paid.toVoters]] as [string, bigint][]).map(([who, x]): [string, bigint] => [who === "You" && j.person !== wallet().publicKey() ? "Who ordered it" : who, x]).filter(([, x]) => x > 0n) : [];
  return (
    <div className="j-page wrap wj-one" data-step={step}>
      <header>
        <p className="wj-by">
          <b>{agent}</b>
          <Whose owner={j.owner} link />
          <span>{pays(j.price)} USDC, with {pays(j.part)} of its own behind it</span>
        </p>
        <h1 className="j-h1">{TITLE(j, agent)}</h1>
      </header>
      <Track j={j} steps={w.steps} />
      <div className="wj-papers">
        <article className="wj-sheet">
          <h2>The job</h2>
          <div>{w.text ?? "Stellar's public server no longer has these words."}</div>
        </article>
        <article>
          <h2>The answer</h2>
          <div>{j.answer ? w.answer ? <Said text={w.answer} /> : "Stellar's public server no longer has these words." : j.end ? "None came." : <span className="j-wait">Not here yet</span>}</div>
        </article>
      </div>
      <Moves j={j} name={agent} again={again} accepted={() => setPaid(j.id)} />
      <Vote j={j} votes={w.votes} />
      {got.length ? (
        <dl className="wj-got">
          {got.map(([who, x]) => (
            <div key={who}>
              <dt>{who}</dt>
              <dd>{usd(x, 2)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {error ? <p className="j-warn">{error}</p> : null}
    </div>
  );
}
