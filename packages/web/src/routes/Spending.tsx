import { useCallback, useEffect, useState } from "react";
import { BudgetClient, fromUnits, type BudgetStatus, type HireRequest } from "@jari/sdk";
import { P, errText } from "../data/chain";
import { rowsOf, useNodes } from "../data/nodes";
import { Panel } from "../ui/Drawer";
import { Progress, useRun } from "../ui/Run";
import { Field } from "../ui/Search";
import { Pick } from "../ui/Seat";
import { Rail, part } from "../ui/Rail";
import { Addr } from "../ui/primitives";

const utc = (n: bigint) => new Date(Number(n) * 1000).toISOString().slice(0, 19);
const label = (a: { owner: string; id: string }) => `${a.owner}/${a.id}`;

export function Spending({ id, initial }: { id: string; initial: BudgetStatus }) {
  const [s, set] = useState(initial);
  const [requests, show] = useState<HireRequest[]>([]);
  const [error, fail] = useState("");
  const [panel, open] = useState<"rules" | "close" | null>(null);
  const r = useRun();
  const rules = s.rules!;
  const session = location.hostname === "127.0.0.1" && new URLSearchParams(location.hash.slice(1)).get("owner");
  const edit = !!session && !s.revoked;
  const refresh = useCallback(async () => {
    const b = new BudgetClient(P.chain, id);
    const [status, waiting] = await Promise.all([b.status(), b.waitingRequests()]);
    set(status);
    show(waiting);
    fail("");
  }, [id]);
  useEffect(() => {
    const look = () => {
      if (!document.hidden && !r.busy) void refresh().catch((e) => fail(errText(e)));
    };
    look();
    const timer = setInterval(look, 10000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [r.busy, refresh]);
  const send = (action: string, args: object = {}) =>
    void r.run(async (step) => {
      if (!edit) throw new Error("Use the local owner link.");
      const res = await fetch("/owner", {
        method: "POST",
        headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
        body: JSON.stringify({ action, args, confirm: id }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.transaction) throw new Error(result?.error ?? "Reopen the local owner link.");
      step({ id: action, note: "Confirmed on testnet", ok: true, hash: result.transaction });
      open(null);
      await refresh().catch((e) => fail(errText(e)));
    });
  return (
    <div className="j-page wrap bd-rules">
      <header>
        <p>Stellar testnet · Test USDC</p>
        <h1 className="j-h1">{s.revoked ? "Budget closed" : s.paused ? "Spending paused" : Number(rules.ends) * 1000 <= Date.now() ? "Budget ended" : "Your AI’s budget"}</h1>
        <p>
          <b>{fromUnits(s.spentToday)}</b> of {fromUnits(rules.perDay)} spent today
        </p>
        <div className="bd-track" role="progressbar" aria-label="Daily spending" aria-valuenow={Math.min(100, part(s.spentToday, rules.perDay) * 100)}>
          {s.spentToday > 0n && <Rail kind="white" share={part(s.spentToday, rules.perDay)} />}
        </div>
        <p>
          {fromUnits(s.balance)} left · {fromUnits(rules.perHire)} per hire
        </p>
        <p>Ask above {fromUnits(rules.askAbove)} USDC</p>
        <div className="bd-actions">
          <button className="btn btn-primary" onClick={() => open("rules")}>
            Spending rules
          </button>
          {edit && (
            <>
              <button className="btn btn-outline" disabled={r.busy || s.paused} onClick={() => send("pause")}>
                Pause
              </button>
              <button className="btn btn-danger" disabled={r.busy} onClick={() => open("close")}>
                Close
              </button>
            </>
          )}
        </div>
        {!session && !s.revoked && (
          <p>
            Manage locally with <code>jari budget --page</code>
          </p>
        )}
        {!panel && <Progress r={r} />}
        {error && <p role="alert">{error}</p>}
      </header>
      <section>
        <h2>Requests</h2>
        {!requests.length && !error && <p>Nothing waiting</p>}
        {requests.map((q) => (
          <article key={String(q.id)}>
            <h3>
              #{String(q.id)} · {q.recipient.id} · {fromUnits(q.amount)} USDC
            </h3>
            <p>
              <Addr a={q.recipient.owner} copy /> · {q.kind === "job" ? "Staked job" : `Limit · Plan ${q.recipient.plan ?? "none"}`}
            </p>
            <p>{q.reason}</p>
            <p>Expires {utc(q.expires).replace("T", " ")} UTC</p>
            {q.approved ? (
              <b>Approved · Waiting for retry</b>
            ) : (
              edit && (
                <div className="bd-actions">
                  <button className="btn btn-primary" disabled={r.busy} onClick={() => send("approve_request", { request: String(q.id) })}>
                    Approve
                  </button>
                  <button className="btn btn-outline" disabled={r.busy} onClick={() => send("reject_request", { request: String(q.id) })}>
                    Reject
                  </button>
                </div>
              )
            )}
          </article>
        ))}
      </section>
      <p>
        Budget <Addr a={id} copy />
      </p>
      <Panel title="Spending rules" open={panel === "rules"} onClose={() => open(null)}>
        <Editor s={s} edit={edit} busy={r.busy} save={(args) => send("set_rules", args)} />
        <Progress r={r} />
      </Panel>
      <Panel title="Close this budget?" open={panel === "close"} onClose={() => open(null)}>
        <p>{fromUnits(s.balance)} USDC returns now.</p>
        <p>Open limits settle separately.</p>
        <button className="btn btn-danger" disabled={r.busy} onClick={() => send("close")}>
          Close permanently
        </button>
        <Progress r={r} />
      </Panel>
    </div>
  );
}

function Editor({ s, edit, busy, save }: { s: BudgetStatus; edit: boolean; busy: boolean; save: (args: object) => void }) {
  const r = s.rules!;
  const [selected, choose] = useState(r.allowed.map(label));
  const [mode, modeOf] = useState(selected.length ? "list" : "any");
  const [q, search] = useState("");
  const rows = rowsOf(useNodes());
  const options = new Map(rows.map((a) => [label({ owner: a.owner.address, id: a.card.id }), a.card.name]));
  for (const a of r.allowed) if (!options.has(label(a))) options.set(label(a), a.id);
  const amounts = [
    ["Per hire", "per_hire", r.perHire],
    ["Per day", "per_day", r.perDay],
    ["Ask above", "ask_above", r.askAbove],
  ] as const;
  return (
    <form
      className="bd-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        save({ ...data, ends: new Date(String(data.ends) + "Z").toISOString(), allowed: mode === "any" ? [] : selected });
      }}
    >
      {amounts.map(([name, key, n]) => (
        <label key={key}>
          {name} · USDC
          <input disabled={!edit} required name={key} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,7})?" defaultValue={fromUnits(n)} />
        </label>
      ))}
      <label>
        {r.ends === 0xffffffffffffffffn && !edit ? "No end date" : "Ends · UTC"}
        {(edit || r.ends !== 0xffffffffffffffffn) && (
          <input disabled={!edit} required name="ends" type="datetime-local" step="1" defaultValue={r.ends === 0xffffffffffffffffn ? "" : utc(r.ends)} />
        )}
      </label>
      {edit && (
        <Pick
          label="Agents"
          value={mode}
          onChange={modeOf}
          options={[
            ["any", "Any"],
            ["list", "My list"],
          ]}
        />
      )}
      {!edit && <b>{selected.length ? "Allowed agents" : "Any agent"}</b>}
      {mode === "list" && (
        <>
          {edit && <Field value={q} onChange={search} placeholder="Find an agent" />}
          {[...options]
            .filter(([id, name]) => selected.includes(id) || (edit && (name + " " + id).toLowerCase().includes(q.toLowerCase())))
            .map(([id, name]) => (
              <label key={id} className="bd-agent">
                <input
                  type="checkbox"
                  disabled={!edit}
                  checked={selected.includes(id)}
                  onChange={(e) => choose(e.target.checked ? [...selected, id] : selected.filter((x) => x !== id))}
                />
                <span>
                  {name}
                  <br />
                  {id}
                </span>
              </label>
            ))}
        </>
      )}
      {edit && (
        <>
          <p>Saving clears requests and resumes spending.</p>
          <button className="btn btn-primary" disabled={busy || (mode === "list" && !selected.length)}>
            Save rules
          </button>
        </>
      )}
    </form>
  );
}
