/**
 * /app, the hire counter. A test wallet in this browser locks XLM, a worker with no
 * model behind it answers, and the referee contract pays or refunds. The order is one
 * sentence you fill in. `?job=` in the address reopens a job from chain.
 */
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { FEE_MARGIN, LIMITS, SAMPLE_CONTRACT, SAMPLE_INVOICES, SAMPLE_MATCH, TESTNET, answerScVal, candidates, judge, solve, sv, utf8, type QuoteTask, type RefAnswer, type RefTask } from "@jari/sdk";
import { Counter, CREW } from "../ui/Counter";
import { Pick } from "../ui/Pick";
import { lineName, money2 } from "../ui/Paper";
import { StampedPaper } from "../ui/Papers";
import { BtnIco, Icon, TxLink } from "../ui/primitives";
import { PAYS, useHire, useWallet, type HireState, type HireWorker } from "../data/hire";
import { P, useChain, useCost } from "../data/chain";
import { recentVerdicts } from "../data/judged";
import { D, accountUrl, nameOf } from "../data/recorded";
import { units } from "../data/format";

const nameFor = (w?: HireState["worker"]) => CREW.find((c) => c.id === w)?.name ?? "The worker";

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
        ? `Text too long: ${bytes.toLocaleString("en-US")} of ${LIMITS.text.toLocaleString("en-US")} letters.`
        : !base.word
          ? "Add a word to look for."
          : utf8(base.word).length > LIMITS.word
            ? `Word too long: ${LIMITS.word} letters at most.`
            : found === 0
              ? `No sentence mentions “${base.word}”.`
              : null;
  return { kind, setKind, text, setText, word, setWord, need, setWant, max, paid, setPaid, task, problem };
}
type Draft = ReturnType<typeof useDraft>;

/** The order, as the sentence you would say. Every bright word can be changed. */
function Say({ d, worker, setWorker, pay, setPay, onPost }: { d: Draft; worker: HireWorker; setWorker: (w: HireWorker) => void; pay: number; setPay: (n: number) => void; onPost: () => void }) {
  const who = CREW.find((c) => c.id === worker)!;
  return (
    <form
      id="order"
      className="say"
      onSubmit={(e) => {
        e.preventDefault();
        onPost();
      }}
    >
      <span>Pay</span>
      <Pick label="Worker" value={worker} onPick={setWorker} choices={CREW.map((c) => ({ value: c.id, label: c.name, note: c.note, art: c.art }))}>
        <img src={who.art} alt="" width={who.w} height={who.h} />
        {who.name}
      </Pick>
      <Pick label="Pay" value={pay} onPick={setPay} choices={PAYS.map((p) => ({ value: p as number, label: `${p} XLM` }))}>
        {pay} XLM
      </Pick>
      <span>to</span>
      <Pick label="Job" value={d.kind} onPick={d.setKind} choices={[{ value: "quotes", label: "find quotes" }, { value: "invoices", label: "match a payment" }]}>
        {d.kind === "quotes" ? "find" : "match"}
      </Pick>
      {d.kind === "quotes" ? (
        <>
          <Pick label="How many" value={d.need} onPick={d.setWant} choices={Array.from({ length: Math.max(1, d.max) }, (_, i) => ({ value: i + 1, label: String(i + 1) }))}>
            {d.need}
          </Pick>
          <span>{d.need === 1 ? "quote" : "quotes"} about</span>
          <span className="say-in">
            <i aria-hidden="true">{d.word || "word"}</i>
            <input aria-label="Word the quotes must mention" value={d.word} placeholder="word" onChange={(e) => d.setWord(e.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="none" />
          </span>
        </>
      ) : (
        <>
          <span>a payment of</span>
          <b>{money2((d.task as { payment: bigint }).payment)}</b>
        </>
      )}
    </form>
  );
}

/** Your own text, written straight onto the paper. */
const TextEditor = ({ d }: { d: Draft }) => <textarea className="ct-text" aria-label="Text to quote from" value={d.text} onChange={(e) => d.setText(e.target.value)} spellCheck={false} autoFocus />;

/** Pick what the customer really paid; the worker only sees the total. */
function Bills({ d }: { d: Draft }) {
  return (
    <div className="ct-bills" role="group" aria-label="Invoices the customer really paid">
      {SAMPLE_INVOICES.map((l, i) => (
        <button
          key={l.label}
          type="button"
          aria-pressed={d.paid.has(i)}
          aria-label={`${l.label}, ${money2(l.cents)}`}
          onClick={() => {
            const n = new Set(d.paid);
            if (n.has(i)) n.delete(i);
            else n.add(i);
            if (n.size) d.setPaid(n);
          }}
        >
          {money2(l.cents)}
        </button>
      ))}
    </div>
  );
}

/** Your own answer, filled in correctly and open to tampering. */
function Answer({ task, value, onChange }: { task: RefTask; value: RefAnswer; onChange: (a: RefAnswer) => void }) {
  if (task.kind === "quotes" && value.kind === "quotes")
    return (
      <div className="ct-write">
        {value.quotes.map((q, i) => (
          <textarea key={i} aria-label={`Quote ${i + 1}`} rows={2} value={q.text} onChange={(e) => onChange({ kind: "quotes", quotes: value.quotes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} spellCheck={false} />
        ))}
      </div>
    );
  if (task.kind === "invoices" && value.kind === "invoices")
    return (
      <div className="ct-bills" role="group" aria-label="Your answer">
        {task.lines.map((l, i) => {
          const on = value.lines.includes(i);
          return (
            <button key={i} type="button" aria-pressed={on} aria-label={`${lineName(task, i)}, ${money2(l)}`} onClick={() => onChange({ kind: "invoices", lines: (on ? value.lines.filter((x) => x !== i) : [...value.lines, i]).sort((a, b) => a - b) })}>
              {money2(l)}
            </button>
          );
        })}
      </div>
    );
  return null;
}

/** One line for what went wrong and what to do; the chain's own words stay a tap away. */
function Trouble({ error }: { error: string }) {
  const say = /to store this right now/.test(error)
    ? "Testnet storage costs too much right now."
    : /may have gone through/.test(error)
    ? "It may have gone through. Check first."
    : /insufficient|underfunded|not enough/i.test(error)
    ? "Not enough XLM. Pick a smaller amount."
    : /NotFound/.test(error)
      ? "There is no such job."
      : /not posted through the referee/i.test(error)
      ? "That job was not hired here."
      : /timed? ?out|timeout|fetch|network|abort|429|50\d/i.test(error)
        ? "Testnet is busy. Try again."
        : "Stellar refused that. Try again.";
  return (
    <div className="hd-trouble" role="alert">
      <strong>{say}</strong>
      <details>
        <summary>Details</summary>
        <p>{error}</p>
      </details>
    </div>
  );
}

const HEAD = (st: HireState, pay: string, wallet: string): string => {
  const who = nameFor(st.worker);
  const you = st.worker === "you";
  // anyone can open a job from its address, so "you" only when this browser paid for it
  const back = `${!st.job || st.job.buyer === wallet ? "You" : "The buyer"} got ${pay} back`;
  switch (st.phase) {
    case "wallet":
      return "Filling a test wallet";
    case "posting":
      return `Locking ${pay}`;
    case "working":
      return st.job ? `${who} is on it` : "Opening the job";
    case "yours":
      return "Your turn. Try to cheat.";
    case "handing":
      return "Handing it in";
    case "answered":
      return "Is it right?";
    case "checking":
      return "Checking the answer";
    case "done":
      return st.verdict?.pass ? `${who} got ${pay}` : back;
    case "expired":
      return st.job?.status === "Open" ? "Nobody answered in time" : you ? "This job is closed" : back;
    default:
      return "";
  }
};

/** The transactions so far, each one a link. */
function Trail({ st }: { st: HireState }) {
  const links = [
    [st.txs.post, "Locked"],
    [st.txs.handIn, "Handed in"],
    [st.txs.check, st.verdict?.pass ? "Paid" : "Refunded"],
  ].filter((x): x is [string, string] => !!x[0]);
  return links.length ? (
    <p className="hd-trail">
      {links.map(([tx, label]) => (
        <TxLink key={label} hash={tx} label={label} />
      ))}
    </p>
  ) : null;
}

/** Jobs this contract has already decided, straight from the escrow. */
function Decided() {
  const q = useChain("judged:recent", recentVerdicts);
  if (!q.data?.length) return null;
  return (
    <section className="hd-done wrap" aria-label="Already stamped">
      <ul>
        {q.data.slice(0, 4).map((j, i) => (
          <li key={j.job.id.toString()}>
            <StampedPaper j={j} i={i} />
          </li>
        ))}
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
  const [writing, setWriting] = useState(false);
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
  // a job opened from its address: nothing of it is known until the chain answers
  const opening = st.phase === "working" && !st.job;
  const payText = st.job ? `${units(st.job.total, 2)} ${nameOf(st.job.token) ?? "tokens"}` : `${pay} XLM`;
  const suggested = useMemo(() => {
    try {
      return solve(task);
    } catch {
      return null;
    }
  }, [task]);
  const edit = mine ?? suggested;
  // the next signature and what the network takes for it, before anyone presses
  const next = drafting ? (d.problem ? null : `post:${pay}:${JSON.stringify(d.task, (_, v) => (typeof v === "bigint" ? String(v) : v))}`) : st.phase === "yours" && edit ? `hand:${st.job?.id}:${JSON.stringify(edit)}` : st.phase === "answered" ? `check:${st.job?.id}` : st.phase === "expired" && st.job?.status === "Open" ? `back:${st.job.id}` : null;
  const quote = useCost(next, () => {
    if (st.phase === "yours") return P.referee.op("hand_in", [sv.address(st.job!.provider), sv.u64(st.job!.id), sv.u32(0), answerScVal(edit!)]);
    if (st.phase === "answered") return P.referee.op("check", [sv.u64(st.job!.id), sv.u32(0)]);
    if (st.phase === "expired") return P.escrow.op("refund_expired", [sv.u64(st.job!.id)]);
    // the wallet may not exist yet, so the simulation borrows a public account that does
    return P.referee.op("post", P.referee.postArgs({ buyer: P.chain.readAccount, provider: D.accounts.hazy, token: TESTNET.xlm, amount: BigInt(pay) * 10_000_000n, task: d.task, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) }));
  });
  const cost = st.cost ?? quote;
  const spare = wallet.balance === null ? null : wallet.balance - ((cost ?? 10_000_000n) * (100n + FEE_MARGIN)) / 100n - 10_000_000n; // left for the worker after the fee
  const short = drafting && spare !== null && spare < BigInt(pay) * 10_000_000n;
  const problem = d.problem ?? (!short ? null : spare! < 50_000_000n ? "Testnet storage costs too much right now." : `Only ${units(wallet.balance!, 2)} XLM left. Pick a smaller amount.`);

  const go = () => {
    if (problem || !drafting) return;
    setMine(null);
    setWriting(false);
    void post(d.task, worker, pay);
  };
  const other: HireWorker = st.worker === "quill" ? "smudge" : st.worker === "smudge" ? "you" : "quill";

  let act: ReactNode = null;
  if (drafting)
    act = writing ? (
      <button type="button" className="btn btn-primary btn-xl" onClick={() => setWriting(false)}>
        Done
      </button>
    ) : (
      <button type="submit" form="order" className="btn btn-primary btn-xl" disabled={!!problem}>
        {worker === "you" ? "Take the job" : `Hire ${nameFor(worker)}`} <BtnIco />
      </button>
    );
  else if (st.phase === "yours" || st.phase === "handing")
    act = (
      <button type="button" className="btn btn-primary btn-xl" onClick={() => st.job && edit && void handIn(st.job, edit)} disabled={st.phase === "handing"}>
        {st.phase === "handing" ? "Handing it in" : "Hand it in"}
      </button>
    );
  else if (st.phase === "answered" || st.phase === "checking")
    act = (
      <button type="button" className="btn btn-primary btn-xl" onClick={() => st.job && void check(st.job)} disabled={st.phase === "checking"}>
        {st.phase === "checking" ? "Checking" : "Press the stamp"}
      </button>
    );
  else if (st.phase === "done")
    act = (
      <>
        <button
          type="button"
          className="btn btn-primary btn-xl"
          onClick={() => {
            setWorker(other);
            reset();
          }}
        >
          {other === "you" ? "Now try to cheat" : `Now hire ${nameFor(other)}`}
        </button>
        <Link to={`/jobs/${st.job?.id}/receipt`} className="btn btn-outline btn-xl">
          Receipt
        </Link>
      </>
    );
  else if (st.phase === "expired")
    act = (
      <>
        {st.job?.status === "Open" ? (
          <button type="button" className="btn btn-primary btn-xl" onClick={() => void refund(st.job!)}>
            Get {payText} back
          </button>
        ) : null}
        <button type="button" className="btn btn-outline btn-xl" onClick={reset}>
          New job
        </button>
      </>
    );

  return (
    <>
      <div className="hd" data-phase={st.phase}>
        <div className="hd-top">
          {drafting ? (
            <Say d={d} worker={worker} setWorker={setWorker} pay={pay} setPay={setPay} onPost={go} />
          ) : (
            <h2 className="hd-head" role="status">
              {HEAD(st, payText, wallet.address)}
            </h2>
          )}
          {st.note ? <p className="hd-note">Testnet is busy. Still trying.</p> : null}
        </div>
        {st.error ? <Trouble error={st.error} /> : null}
        <Counter
          phase={st.phase}
          task={task}
          answer={st.answer}
          verdict={st.verdict}
          jobId={st.job?.id.toString()}
          pay={payText}
          opening={opening}
          worker={drafting ? worker : (st.worker ?? "other")}
          onWorker={setWorker}
          onStamp={() => st.job && void check(st.job)}
          editor={st.phase === "yours" && edit ? <Answer task={task} value={edit} onChange={setMine} /> : drafting && writing ? <TextEditor d={d} /> : drafting && d.kind === "invoices" ? <Bills d={d} /> : undefined}
          tools={
            <>
              {d.kind === "invoices" || d.text === SAMPLE_CONTRACT ? <span className="ct-tag">Sample</span> : null}
              {d.kind === "quotes" && !writing ? (
                <button type="button" className="ct-edit" onClick={() => setWriting(true)}>
                  <Icon name="pencil" size={20} /> Edit
                </button>
              ) : null}
            </>
          }
        />
        <div className="hd-act">
          {drafting && problem ? (
            <p className="hd-problem" role="status">
              {problem}
            </p>
          ) : null}
          <div className="hd-btns">{act}</div>
          <Trail st={st} />
          <div className="hd-money">
            {cost !== null ? (
              <span>
                Network fee <b>{units(cost, 1)} XLM</b>
              </span>
            ) : null}
            <a className="hd-wallet" href={accountUrl(wallet.address)} target="_blank" rel="noreferrer">
              Test wallet {wallet.balance !== null ? <b>{units(wallet.balance, 0)} XLM</b> : null}
            </a>
          </div>
        </div>
      </div>
      {st.phase === "yours" && edit && mine ? (
        <p className="sr-only" role="status">
          {judge(task, edit).pass ? "Still correct" : "Changed"}
        </p>
      ) : null}
      {drafting ? <Decided /> : null}
    </>
  );
}
