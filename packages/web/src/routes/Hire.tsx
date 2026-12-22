/**
 * /app, the hire desk. A test wallet in this browser locks XLM, a worker with no
 * model behind it answers, and the referee contract pays or refunds. `?job=` in
 * the address reopens a job from chain.
 */
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  LIMITS,
  SAMPLE_CONTRACT,
  SAMPLE_INVOICES,
  SAMPLE_MATCH,
  WORKERS,
  candidates,
  judge,
  solve,
  utf8,
  verdictText,
  type QuoteTask,
  type RefAnswer,
  type RefTask,
} from "@pumasi/sdk";
import { Desk, Impression, lineName, money2, taskTitle } from "../ui/Desk";
import { BtnIco, Icon, TxLink } from "../ui/primitives";
import { PAYS, useHire, useWallet, type HireState, type HireWorker } from "../data/hire";
import { P, jobs, useChain } from "../data/chain";
import { accountUrl, nameOf } from "../data/recorded";
import { short, units } from "../data/format";

const WHO: { id: HireWorker; name: string; line: string; art: string }[] = [
  { id: "quill", name: WORKERS.quill.name, line: "Does the job properly", art: "/art/worker-quill.webp" },
  { id: "smudge", name: WORKERS.smudge.name, line: "Gets one thing wrong on purpose", art: "/art/worker-smudge.webp" },
  { id: "you", name: "You", line: "Answer it, or try to cheat", art: "/art/tally-stick.webp" },
];
const nameFor = (w?: HireState["worker"]) => (w === "you" ? "You" : w === "quill" || w === "smudge" ? WORKERS[w].name : "Worker");

/** The two ready-made jobs, editable. */
function useDraft() {
  const [kind, setKind] = useState<RefTask["kind"]>("quotes");
  const [text, setText] = useState(SAMPLE_CONTRACT);
  const [word, setWord] = useState("deposit");
  const [want, setWant] = useState(3);
  const [paid, setPaid] = useState<Set<number>>(() => new Set((solve(SAMPLE_MATCH) as { lines: number[] }).lines));
  const base: QuoteTask = { kind: "quotes", text, word: word.trim(), need: 1, minLen: 12 };
  const found = candidates(base).length;
  const max = Math.min(found, LIMITS.quotes);
  const need = Math.max(1, Math.min(want, max));
  const task: RefTask = kind === "quotes" ? { ...base, need } : { kind: "invoices", lines: SAMPLE_INVOICES.map((l) => l.cents), payment: [...paid].reduce((a, i) => a + SAMPLE_INVOICES[i].cents, 0n) };
  const bytes = utf8(text).length;
  const problem =
    kind === "invoices"
      ? null
      : bytes > LIMITS.text
        ? `The text is ${bytes.toLocaleString("en-US")} characters; the contract takes up to ${LIMITS.text.toLocaleString("en-US")}.`
        : !base.word
          ? "Pick the word the quotes should mention."
          : utf8(base.word).length > LIMITS.word
            ? `The word can be up to ${LIMITS.word} characters.`
            : found === 0
              ? `No sentence in this text mentions “${base.word}”.`
              : null;
  return { kind, setKind, text, setText, word, setWord, need, setWant, max, found, paid, setPaid, task, problem };
}
type Draft = ReturnType<typeof useDraft>;

function Order({ d, worker, setWorker, pay, setPay, busy, onPost, wallet }: { d: Draft; worker: HireWorker; setWorker: (w: HireWorker) => void; pay: number; setPay: (n: number) => void; busy: string | null; onPost: () => void; wallet: ReturnType<typeof useWallet> }) {
  const who = WHO.find((w) => w.id === worker)!;
  const short_ = wallet.balance !== null && wallet.balance < BigInt(pay + 2) * 10_000_000n;
  return (
    <form
      className="order"
      onSubmit={(e) => {
        e.preventDefault();
        if (!d.problem && !busy && !short_) onPost();
      }}
    >
      <fieldset disabled={!!busy}>
        <legend className="sr-only">The job</legend>
        <div className="pick2" role="group" aria-label="Kind of job">
          <button type="button" aria-pressed={d.kind === "quotes"} onClick={() => d.setKind("quotes")}>
            Find exact quotes
          </button>
          <button type="button" aria-pressed={d.kind === "invoices"} onClick={() => d.setKind("invoices")}>
            Match a payment
          </button>
        </div>
        {d.kind === "quotes" ? (
          <>
            <p className="blank">
              Find
              <span className="step">
                <button type="button" aria-label="One less" onClick={() => d.setWant(Math.max(1, d.need - 1))} disabled={d.need <= 1}>
                  −
                </button>
                <output aria-live="polite">{d.need}</output>
                <button type="button" aria-label="One more" onClick={() => d.setWant(Math.min(d.max, d.need + 1))} disabled={d.need >= d.max}>
                  +
                </button>
              </span>
              {d.need === 1 ? "sentence" : "sentences"} about
              <input className="blank-in" aria-label="Word the quotes must mention" value={d.word} onChange={(e) => d.setWord(e.target.value)} size={Math.max(5, d.word.length)} spellCheck={false} />
            </p>
            <label className="sr-only" htmlFor="src">
              Text to quote from
            </label>
            <textarea id="src" className="input order-text" rows={3} value={d.text} onChange={(e) => d.setText(e.target.value)} spellCheck={false} />
            <p className={`hint ${d.problem ? "hint-bad" : ""}`}>{d.problem ?? `${d.found} ${d.found === 1 ? "sentence mentions" : "sentences mention"} it. Paste your own text if you like.`}</p>
          </>
        ) : (
          <>
            <p className="blank blank-pay">
              A customer paid <strong className="mono">{money2((d.task as { payment: bigint }).payment)}</strong> and did not say for what.
            </p>
            <div className="bills" role="group" aria-label="Invoices the customer really paid">
              {SAMPLE_INVOICES.map((l, i) => (
                <button
                  key={l.label}
                  type="button"
                  aria-pressed={d.paid.has(i)}
                  onClick={() => {
                    const n = new Set(d.paid);
                    if (n.has(i)) n.delete(i);
                    else n.add(i);
                    if (n.size) d.setPaid(n);
                  }}
                >
                  <span>{l.label}</span>
                  <span className="mono">{money2(l.cents)}</span>
                </button>
              ))}
            </div>
            <p className="hint">Choose what was paid. The worker only sees the total.</p>
          </>
        )}
      </fieldset>

      <fieldset disabled={!!busy}>
        <legend className="order-q">Who does it?</legend>
        <div className="who" role="radiogroup" aria-label="Worker">
          {WHO.map((w) => (
            <button key={w.id} type="button" role="radio" aria-checked={worker === w.id} className={`who-card who-${w.id}`} onClick={() => setWorker(w.id)}>
              <img src={w.art} alt="" width={120} height={150} />
              <strong>{w.name}</strong>
              <span>{w.line}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={!!busy} className="order-pay">
        <legend className="order-q">What is it worth?</legend>
        <div className="pick2 pick3" role="group" aria-label="Pay">
          {PAYS.map((p) => (
            <button key={p} type="button" aria-pressed={pay === p} onClick={() => setPay(p)}>
              {p} XLM
            </button>
          ))}
        </div>
      </fieldset>

      <button type="submit" className="btn btn-primary order-go" disabled={!!d.problem || !!busy || short_}>
        {busy ?? (worker === "you" ? `Lock ${pay} XLM and write it myself` : `Lock ${pay} XLM and hire ${who.name}`)}
      </button>
      <p className="order-wallet">
        {short_ ? (
          <>This wallet has {units(wallet.balance!, 2)} XLM left. Pick a smaller amount, or get your refund from an open job.</>
        ) : (
          <>
            You pay from a{" "}
            <a href={accountUrl(wallet.address)} target="_blank" rel="noreferrer">
              test wallet in this browser
            </a>
            {wallet.balance !== null ? <>, {units(wallet.balance, 2)} XLM</> : <>. It is filled with free test money</>}.
          </>
        )}
      </p>
    </form>
  );
}

function Step({ on, now, children, tx, label }: { on: boolean; now?: boolean; children: React.ReactNode; tx?: string; label: string }) {
  return (
    <li className={`hstep ${on ? "on" : ""} ${now ? "now" : ""}`}>
      <span className="hstep-dot" aria-hidden="true">
        {on ? <Icon name="check" size={14} weight="bold" /> : null}
      </span>
      <span className="hstep-text">{children}</span>
      {tx ? <TxLink hash={tx} label={label} /> : null}
    </li>
  );
}

function Status({ st, pay, balance, onCheck, onHandIn, onReset, onNext, onRefund }: { st: HireState; pay: string; balance: bigint | null; onCheck: () => void; onHandIn: () => void; onReset: () => void; onNext: (w: HireWorker) => void; onRefund: () => void }) {
  const who = nameFor(st.worker);
  const you = st.worker === "you";
  const v = st.verdict;
  const id = st.job?.id.toString();
  const locked = !["wallet", "posting"].includes(st.phase);
  const handed = !!st.answer && !["yours", "handing"].includes(st.phase);
  const head: Record<string, string> = {
    wallet: "Filling your test wallet",
    posting: `Locking ${pay}`,
    working: `${who} is on it`,
    yours: "Your turn to answer",
    handing: "Handing it in",
    answered: you ? "Will it pass?" : `${who} handed it in`,
    checking: "The contract is checking",
    done: v?.pass ? "Paid" : "Refused",
    expired: "Nobody answered in time",
  };
  const other: HireWorker = st.worker === "quill" ? "smudge" : st.worker === "smudge" ? "you" : "quill";
  return (
    <div className="hs" data-phase={st.phase}>
      <h2 className="hs-head" role="status">
        {head[st.phase]}
      </h2>
      <p className="hs-sub">
        {st.phase === "wallet" ? "Stellar's Friendbot gives every new test wallet 10,000 XLM. This happens once." : null}
        {st.phase === "posting" ? "The money goes to the escrow contract. Nobody can take it out until the check has run." : null}
        {st.phase === "working" ? `${pay} is in the box. ${who} reads the job from the chain, works it out and hands in an answer.` : null}
        {st.phase === "yours" ? "The answer is filled in correctly. Change a letter or a number and see whether the contract lets it through." : null}
        {st.phase === "handing" ? "Writing your answer to the chain." : null}
        {st.phase === "answered" ? "Nobody has been paid yet. Press the stamp and the contract compares the answer with the job." : null}
        {st.phase === "checking" ? "The check and the payment happen in the same transaction." : null}
        {st.phase === "done" && v && st.task ? (
          <>
            {verdictText(v, st.task)} {v.pass ? `${you ? "Your worker wallet" : who} has the ${pay}.` : `Your ${pay} came back.`}
          </>
        ) : null}
        {st.phase === "expired" ? "The deadline has passed, so the escrow gives the money back to whoever posted the job." : null}
      </p>
      {st.error ? (
        <p className="hs-error" role="alert">
          {st.error}
        </p>
      ) : null}
      {st.note ? <p className="hint">Still trying: {st.note}</p> : null}
      <ol className="hsteps">
        <Step on={locked} now={!locked} tx={st.txs.post} label="Locked">
          {pay} in the box
        </Step>
        <Step on={handed} now={locked && !handed} tx={st.txs.handIn} label="Handed in">
          {you ? "You hand in an answer" : `${who} hands in an answer`}
        </Step>
        <Step on={!!v} now={handed && !v} tx={st.txs.check} label="Checked">
          {v ? (v.pass ? "Contract passed it and paid" : "Contract refused it and refunded") : "Contract checks it"}
        </Step>
      </ol>
      {balance !== null ? (
        <p className="hs-wallet">
          Your test wallet <strong>{units(balance, 2)} XLM</strong>
        </p>
      ) : null}
      <div className="hs-act">
        {st.phase === "yours" || st.phase === "handing" ? (
          <button type="button" className="btn btn-primary" onClick={onHandIn} disabled={st.phase === "handing"}>
            {st.phase === "handing" ? "Handing it in…" : "Hand it in"}
          </button>
        ) : null}
        {st.phase === "answered" || st.phase === "checking" ? (
          <button type="button" className="btn btn-primary" onClick={onCheck} disabled={st.phase === "checking"}>
            {st.phase === "checking" ? "Checking…" : "Press the stamp"}
          </button>
        ) : null}
        {st.phase === "expired" && st.job?.status === "Open" ? (
          <button type="button" className="btn btn-primary" onClick={onRefund}>
            Get the {pay} back
          </button>
        ) : null}
        {st.phase === "done" ? (
          <>
            <Link to={`/jobs/${id}/receipt`} className="btn btn-primary">
              See the receipt <BtnIco />
            </Link>
            <button type="button" className="btn btn-outline" onClick={() => onNext(other)}>
              {other === "you" ? "Now try to cheat" : `Now hire ${nameFor(other)}`}
            </button>
          </>
        ) : null}
        {st.phase === "expired" ? (
          <button type="button" className="btn btn-outline" onClick={onReset}>
            New job
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Your own answer, filled in correctly and open to tampering. */
function Editor({ task, value, onChange }: { task: RefTask; value: RefAnswer; onChange: (a: RefAnswer) => void }) {
  if (task.kind === "quotes" && value.kind === "quotes")
    return (
      <div className="tk-edit">
        {value.quotes.map((q, i) => (
          <textarea key={i} aria-label={`Quote ${i + 1}`} rows={2} value={q.text} onChange={(e) => onChange({ kind: "quotes", quotes: value.quotes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} spellCheck={false} />
        ))}
      </div>
    );
  if (task.kind === "invoices" && value.kind === "invoices")
    return (
      <div className="tk-edit tk-ticks">
        {task.lines.map((l, i) => {
          const on = value.lines.includes(i);
          return (
            <button key={i} type="button" aria-pressed={on} onClick={() => onChange({ kind: "invoices", lines: (on ? value.lines.filter((x) => x !== i) : [...value.lines, i]).sort((a, b) => a - b) })}>
              <span>{lineName(task, i)}</span>
              <span className="mono">{money2(l)}</span>
            </button>
          );
        })}
      </div>
    );
  return null;
}

/** Jobs this contract has already decided, straight from the escrow. */
function Decided() {
  const q = useChain("jobs", jobs);
  const list = (q.data ?? []).filter((j) => j.milestones.some((m) => m.verifiers[0] === P.referee.id && m.attestations.length)).slice(0, 4);
  if (!list.length) return null;
  return (
    <section className="decided" aria-label="Decided by the contract">
      <h2 className="h2">Already stamped</h2>
      <ul className="stubs">
        {list.map((j) => {
          const pass = j.milestones[0].attestations[0].pass;
          return (
            <li key={j.id.toString()}>
              <Link to={`/jobs/${j.id}/receipt`} className="stub">
                <span className="stub-id">Job {j.id.toString()}</span>
                <span className="stub-amt">
                  {units(j.total, 2)} {nameOf(j.token) ?? "tokens"}
                </span>
                <Impression pass={pass} small />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function HireDesk() {
  const [params, setParams] = useSearchParams();
  const wallet = useWallet();
  const d = useDraft();
  const [worker, setWorker] = useState<HireWorker>(() => {
    const w = new URLSearchParams(location.search).get("worker");
    return w === "smudge" || w === "you" ? w : "quill";
  });
  const [pay, setPay] = useState<number>(25);
  const [mine, setMine] = useState<RefAnswer | null>(null);
  const onJob = useCallback(
    (id: string | null) =>
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          if (id) n.set("job", id);
          else n.delete("job");
          return n;
        },
        { replace: true, preventScrollReset: true },
      ),
    [setParams],
  );
  const { st, post, handIn, check, reset, refund } = useHire(wallet, params.get("job"), onJob);
  const task = st.task ?? d.task;
  const drafting = st.phase === "draft";
  const payText = st.job ? `${units(st.job.total, 2)} ${nameOf(st.job.token) ?? "tokens"}` : `${pay} XLM`;
  const suggested = useMemo(() => {
    try {
      return solve(task);
    } catch {
      return null;
    }
  }, [task]);
  const edit = mine ?? suggested;

  const go = (w: HireWorker) => {
    setMine(null);
    void post(d.task, w, pay);
  };
  return (
    <div className={`hire ${drafting ? "" : "hire-on"}`}>
      <div className="hire-panel">
        {drafting ? (
          <>
            {st.error ? (
              <p className="hs-error" role="alert">
                {st.error}
              </p>
            ) : null}
            <Order d={d} worker={worker} setWorker={setWorker} pay={pay} setPay={setPay} busy={null} onPost={() => go(worker)} wallet={wallet} />
          </>
        ) : (
          <Status
            st={st}
            pay={payText}
            balance={wallet.balance}
            onCheck={() => st.job && void check(st.job)}
            onHandIn={() => st.job && edit && void handIn(st.job, edit)}
            onReset={reset}
            onRefund={() => st.job && void refund(st.job)}
            onNext={(w) => {
              setWorker(w);
              reset();
            }}
          />
        )}
      </div>
      <Desk
        phase={st.phase}
        task={task}
        answer={st.answer}
        verdict={st.verdict}
        jobId={st.job?.id.toString()}
        pay={payText}
        who={drafting ? nameFor(worker) : nameFor(st.worker)}
        onStamp={() => st.job && void check(st.job)}
        editor={st.phase === "yours" && edit ? <Editor task={task} value={edit} onChange={setMine} /> : undefined}
      />
      {st.phase === "yours" && edit && mine ? <p className="sr-only" role="status">{judge(task, edit).pass ? "Still correct" : "Changed"}</p> : null}
      <Decided />
    </div>
  );
}
