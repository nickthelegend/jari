/**
 * /app: Ava (Claude Haiku) chat with tool-call cards + the budget rail. Posting a message
 * streams real tool calls from the agent server. When the server is unreachable: a designed
 * "Setup required" state and the last recorded real session, labelled as a recording.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ToolCallCard, type ToolCall } from "../ui/ToolCallCard";
import { BudgetMeter, RevokeButton } from "../ui/BudgetMeter";
import { Addr, Avatar, Icon, Status } from "../ui/primitives";
import { ErrorState, LoadingRows, SetupRequired } from "../ui/States";
import { API, streamChat, useHealth, type ChatEvent } from "../data/api";
import { AVA_BUDGET, chatRun, nameOf } from "../data/recorded";
import { budget, useChain } from "../data/chain";
import { dayLabel, isoShort } from "../data/format";

type Part = { kind: "text"; text: string } | { kind: "call"; call: ToolCall };
interface Turn {
  role: "user" | "ava";
  text?: string;
  parts: Part[];
  error?: string;
  done?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
}

const SUGGEST = [
  "List the providers and quote the cheapest one for a schema-verified fact job",
  "Get facts with exact quotes about https://en.wikipedia.org/wiki/Stellar_(payment_network), one milestone of 0.2 USDC",
  "Swap 0.5 USDC to XLM with a swap intent and wait for it to settle",
  "Show my budget status",
];

/** Fold a stream of chat events into turns (used for live streams and the recording). */
function apply(turns: Turn[], e: ChatEvent): Turn[] {
  const t = [...turns];
  let cur = t[t.length - 1];
  if (!cur || cur.role !== "ava") {
    cur = { role: "ava", parts: [] };
    t.push(cur);
  } else {
    cur = { ...cur, parts: [...cur.parts] };
    t[t.length - 1] = cur;
  }
  const last = cur.parts[cur.parts.length - 1];
  switch (e.event) {
    case "text":
      if (last?.kind === "text") cur.parts[cur.parts.length - 1] = { kind: "text", text: last.text + e.data.delta };
      else cur.parts.push({ kind: "text", text: e.data.delta });
      break;
    case "tool_call":
      cur.parts.push({ kind: "call", call: { id: e.data.id, name: e.data.name, input: e.data.input, txs: [] } });
      break;
    case "tool_result": {
      const i = cur.parts.findIndex((p) => p.kind === "call" && p.call.id === e.data.id);
      if (i >= 0) {
        const p = cur.parts[i] as { kind: "call"; call: ToolCall };
        cur.parts[i] = { kind: "call", call: { ...p.call, result: e.data } };
      }
      break;
    }
    case "tx": {
      for (let i = cur.parts.length - 1; i >= 0; i--) {
        const p = cur.parts[i];
        if (p.kind === "call") {
          cur.parts[i] = { kind: "call", call: { ...p.call, txs: [...p.call.txs, e.data] } };
          break;
        }
      }
      break;
    }
    case "error":
      cur.error = `${e.data.error} (${e.data.code})`;
      break;
    case "done":
      cur.done = true;
      cur.usage = e.data.usage;
      break;
  }
  return t;
}

/** Ava writes light markdown: render **bold** only; everything else stays as text. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p))}</>;
}

function Bubble({ turn }: { turn: Turn }) {
  if (turn.role === "user")
    return (
      <div className="turn turn-user">
        <div className="bubble-user">{turn.text}</div>
      </div>
    );
  return (
    <div className="turn turn-ava">
      <div className="ava-head">
        <Avatar name="Ava" size={32} />
        <span className="small strong">Ava</span>
        <span className="chip chip-muted">claude-haiku-5-5</span>
        {!turn.done && !turn.error ? (
          <span className="tool-status running small">
            <span className="dot" /> working
          </span>
        ) : null}
      </div>
      {turn.parts.map((p, i) =>
        p.kind === "text" ? (
          <p key={i} className="ava-text">
            <Rich text={p.text} />
          </p>
        ) : (
          <ToolCallCard key={p.call.id} call={p.call} />
        ),
      )}
      {turn.error ? (
        <p className="tool-error small" role="alert">
          {turn.error}
        </p>
      ) : null}
      {turn.done && turn.usage ? (
        <p className="mono small muted">
          {turn.usage.inputTokens.toLocaleString("en-US")} in · {turn.usage.outputTokens.toLocaleString("en-US")} out tokens
        </p>
      ) : null}
    </div>
  );
}

function BudgetRail({ budgetId, health }: { budgetId: string; health: ReturnType<typeof useHealth> }) {
  const q = useChain(`budget:${budgetId}`, () => budget(budgetId));
  return (
    <aside className="app-rail" aria-label="Budget">
      <div className="spread">
        <p className="label">Ava's budget · live</p>
        <a className="mono small" href={`https://stellar.expert/explorer/testnet/contract/${budgetId}`} target="_blank" rel="noreferrer">
          {budgetId.slice(0, 8)}…
        </a>
      </div>
      {q.status === "loading" ? <LoadingRows rows={3} height={44} label="Reading the budget contract…" /> : null}
      {q.status === "error" ? <ErrorState error={q.error} retry={q.retry} title="Budget read failed" /> : null}
      {q.status === "ok" ? (
        <>
          <BudgetMeter
            rail
            unit="USDC"
            revoked={q.data.status.revoked}
            balance={q.data.status.balance}
            left={q.data.status.caps.perDay - q.data.status.spentToday}
            leftOf={q.data.status.caps.perDay}
            rows={[
              { label: "Today", spent: q.data.status.spentToday, cap: q.data.status.caps.perDay },
              ...(["job", "swap", "channel"] as const).map((k) => ({ label: k, spent: q.data.spentOn[k] ?? 0n, cap: q.data.status.caps.perKind[k] ?? 0n })),
            ]}
          />
          <p className="small muted">
            Owner <Addr a={q.data.status.owner} plain /> · agent <Addr a={q.data.status.agent} plain />
          </p>
          <RevokeButton budgetId={budgetId} owner={q.data.status.owner} health={health} disabled={q.data.status.revoked} />
          <Link to="/budget" className="small">
            Caps per provider and kind, spends and revokes
          </Link>
        </>
      ) : null}
    </aside>
  );
}

export function AppChat() {
  const health = useHealth();
  const [params] = useSearchParams();
  const [input, setInput] = useState(params.get("prompt") ?? "");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<string>();
  const endRef = useRef<HTMLDivElement>(null);
  const up = health.state === "up";
  const ready = up && health.health.anthropic === "ready";
  const budgetId = up ? (health.health.contracts?.budget ?? AVA_BUDGET) : AVA_BUDGET;

  const recording = useMemo(() => {
    let t: Turn[] = [{ role: "user", text: chatRun?.data.message, parts: [] }];
    for (const e of chatRun?.data.events ?? []) t = apply(t, e as ChatEvent);
    return t;
  }, []);

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns]);

  async function send(text: string) {
    const msg = text.trim();
    if (!msg || busy || !ready) return;
    setBusy(true);
    setInput("");
    setTurns((t) => [...t, { role: "user", text: msg, parts: [] }, { role: "ava", parts: [] }]);
    try {
      await streamChat(msg, session, (e) => {
        if (e.event === "session") setSession(e.data.sessionId);
        setTurns((t) => apply(t, e));
      });
    } catch (e) {
      setTurns((t) => apply(t, { event: "error", data: { error: (e as Error).message, code: "request_failed" } }));
    } finally {
      setTurns((t) => {
        const last = t[t.length - 1];
        return last?.role === "ava" && !last.done ? [...t.slice(0, -1), { ...last, done: true }] : t;
      });
      setBusy(false);
    }
  }

  const at = chatRun?.data.startedAt as string;
  return (
    <div className="app-page">
      <div className="wrap app-grid">
        <section className="app-main" aria-label="Chat with Ava">
          <header className="app-head">
            <div className="row">
              <Avatar name="Ava" size={56} />
              <div>
                <h1 className="h3">Ava, buyer agent</h1>
                <p className="small muted">Claude Haiku with Pumasi tools. Every money step goes through the owner's budget on testnet.</p>
              </div>
            </div>
            <span className="app-conn">
              {health.state === "checking" ? (
                <Status s="Pending">checking server</Status>
              ) : up ? (
                <Status s={ready ? "Completed" : "Failed"}>{ready ? "agent server connected" : "server up · no model key"}</Status>
              ) : (
                <Status s="Failed">agent server offline</Status>
              )}
            </span>
          </header>

          {health.state === "down" ? (
            <SetupRequired what="Start the agent server to chat with Ava" command="pnpm agent">
              <p className="small muted">
                The app looks for it at <code className="kbd">{API}</code> (<code className="kbd">VITE_PUMASI_API</code>; the server reads <code className="kbd">PORT</code> from <code className="kbd">.env</code>). {health.error}.
              </p>
              <button type="button" className="btn btn-outline btn-sm" onClick={health.recheck}>
                Check again
              </button>
            </SetupRequired>
          ) : null}
          {up && !ready ? <SetupRequired what="Ava needs a Claude key on the agent server" env="ANTHROPIC_API_KEY" compact /> : null}

          <div className="chat-log" aria-live="polite">
            {ready && turns.length === 0 ? (
              <div className="chat-ready">
                <img className="chat-ready-art" src="/art/empty-chat.webp" alt="" width={140} height={140} />
                <p className="h3 row">
                  <span className="ready-dot" aria-hidden="true" /> Ava is ready
                </p>
                <p className="small muted">Waiting for your instructions. Each money step is a real testnet tx through the budget on the right.</p>
                <div className="suggest">
                  {SUGGEST.map((s) => (
                    <button key={s} type="button" className="suggest-chip" onClick={() => send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {turns.map((t, i) => (
              <Bubble key={i} turn={t} />
            ))}
            <div ref={endRef} />
            {!ready && health.state !== "checking" ? (
              <div className="recording">
                <div className="recording-bar">
                  <span className="chip chip-kaki">Recording, not live</span>
                  <span className="small muted">
                    Ava's last real session, {at ? `${dayLabel(at)} ${isoShort(at).slice(11)}` : ""} · {chatRun?.file} · budget {nameOf(chatRun?.data.budget) ?? chatRun?.data.budget}
                  </span>
                </div>
                {recording.map((t, i) => (
                  <Bubble key={i} turn={t} />
                ))}
              </div>
            ) : null}
          </div>

          <form
            className={`composer ${ready ? "live" : ""}`}
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <label htmlFor="msg" className="sr-only">
              Message Ava
            </label>
            <textarea
              id="msg"
              className="composer-input"
              rows={2}
              value={input}
              placeholder={ready ? "Ask Ava to hire, verify, swap or check the budget…" : "Start the agent server (pnpm agent) to chat"}
              disabled={!ready || busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
            />
            <button type="submit" className="send-btn" aria-label="Send" disabled={!ready || busy || !input.trim()}>
              <Icon name="send" size={20} weight="bold" />
            </button>
          </form>
          <p className="small muted composer-note">Server-side caps: 3 USDC per job, 3 USDC per swap, 10 USDC a day across all sessions, whatever the model says.</p>
        </section>
        <BudgetRail budgetId={budgetId} health={health} />
      </div>
    </div>
  );
}
