import { pageOf } from "../data/paymentPage";
import { useCallback, useEffect, useState } from "react";
import { BudgetClient, fromUnits, type BudgetStatus, type HireRequest } from "@jari/sdk";
import { P, errText } from "../data/chain";
import { isOurs, rowsOf, useNodes } from "../data/nodes";
import { Panel } from "../ui/Drawer";
import { Progress, useRun } from "../ui/Run";
import { Field } from "../ui/Search";
import { Chair, Pick } from "../ui/Seat";
import { useNow } from "./Agent";
import { Rail, part } from "../ui/Rail";
import { Addr } from "../ui/primitives";

const utc = (n: bigint) => new Date(Number(n) * 1000).toISOString().slice(0, 19);
const label = (a: { owner: string; id: string }) => `${a.owner}/${a.id}`;

const left = (ends: bigint, now: number) => {
  const s = Math.max(0, Number(ends) - Number(now));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Spending({ id, initial }: { id: string; initial: BudgetStatus }) {
  const [s, set] = useState(initial);
  const [requests, show] = useState<HireRequest[]>([]);
  const [error, fail] = useState("");
  const [panel, open] = useState<"rules" | "close" | null>(null);
  const r = useRun();
  const now = useNow();
  const listed = rowsOf(useNodes());
  // the name only from the listing of exactly this owner; anybody can call an agent "foreman"
  const whoIs = (a: { owner: string; id: string }) => listed.find((x) => x.owner.address === a.owner && x.card.id === a.id);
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
      const page = pageOf(step);
      if (page) page.committed = true;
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
        <p className="bd-left">
          <b>{fromUnits(s.balance)}</b> USDC left
        </p>
        <div className="bd-track" role="progressbar" aria-label="Daily spending" aria-valuenow={Math.min(100, part(s.spentToday, rules.perDay) * 100)}>
          {s.spentToday > 0n && <Rail kind="white" share={part(s.spentToday, rules.perDay)} />}
        </div>
        <p>
          {fromUnits(s.spentToday)} of {fromUnits(rules.perDay)} spent today
        </p>
        <dl className="bd-three">
          {[
            ["A hire", rules.perHire],
            ["A day", rules.perDay],
            ["Asks above", rules.askAbove],
          ].map(([name, n]) => (
            <div key={String(name)}>
              <dt>{String(name)}</dt>
              <dd>{fromUnits(n as bigint)}</dd>
            </div>
          ))}
        </dl>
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
            Manage locally with <code>pnpm jari budget --page</code>
          </p>
        )}
        {!panel && <Progress r={r} />}
        {error && <p role="alert">{error}</p>}
      </header>
      <section>
        {!requests.length && !error && (
          <div className="bd-quiet">
            <Chair who="empty" small eager />
            <p>Nothing waiting</p>
          </div>
        )}
        {requests.map((q) => (
          <article key={String(q.id)} data-approved={q.approved || undefined}>
            <Chair who={isOurs(q.recipient.owner) ? q.recipient.id : "other"} small eager />
            <h2>
              {whoIs(q.recipient)?.card.name ?? q.recipient.id} for {fromUnits(q.amount)} USDC?
            </h2>
            <p className="bd-why">{q.reason}</p>
            <p>
              {q.kind === "job" ? "Staked job" : "Limit"} · {left(q.expires, now)} left · <Addr a={q.recipient.owner} copy />
            </p>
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
      <p className="bd-id">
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
