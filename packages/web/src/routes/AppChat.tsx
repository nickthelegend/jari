/**
 * /app?tab=ava: Ava (Claude Haiku) at work. A message streams her real tool calls from the agent server.
 * Without that server or its key the page says so and plays back her last real session, marked as a recording.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { ToolCallCard, type ToolCall } from "../ui/ToolCallCard";
import { bustOf } from "../ui/art";
import { Drawer } from "../ui/Drawer";
import { Standing } from "../ui/Standing";
import { StopButton } from "../ui/Stop";
import { Avatar, Copy, Icon } from "../ui/primitives";
import { API, streamChat, useHealth, type ChatEvent } from "../data/api";
import { AVA_BUDGET, chatRun } from "../data/recorded";
import { budget, useChain } from "../data/chain";
import { dayLabel, units } from "../data/format";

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
  ["Find the cheapest worker", "List the providers and quote the cheapest one for a schema-verified fact job"],
  ["Quote a web page", "Get facts with exact quotes about https://en.wikipedia.org/wiki/Stellar_(payment_network), one milestone of 0.2 USDC"],
  ["Swap 0.5 USDC to XLM", "Swap 0.5 USDC to XLM with a swap intent and wait for it to settle. If no solver can reach Horizon's price, the pool price is fine as the floor."],
  ["What can you spend?", "Show my budget status"],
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

function Said({ turn }: { turn: Turn }) {
  if (turn.role === "user") return <p className="av-you">{turn.text}</p>;
  return (
    <div className="av-turn">
      {turn.parts.map((p) => (p.kind === "text" ? p.text.trim() ? <p key={p.text.slice(0, 24)} className="av-text"><Rich text={p.text.trim()} /></p> : null : <ToolCallCard key={p.call.id} call={p.call} />))}
      {!turn.done && !turn.error ? <span className="av-busy" role="status" aria-label="Ava is working" /> : null}
      {turn.error ? (
        <p className="av-text" role="alert">
          {turn.error}
        </p>
      ) : null}
      {turn.done && turn.usage ? <p className="av-tokens">{(turn.usage.inputTokens + turn.usage.outputTokens).toLocaleString("en-US")} tokens, Claude Haiku 5.5</p> : null}
    </div>
  );
}

/** Her money, under her feet: what is left today and the switch that ends it. */
function Purse({ budgetId, health }: { budgetId: string; health: ReturnType<typeof useHealth> }) {
  const q = useChain(`budget:${budgetId}`, () => budget(budgetId));
  const s = q.data?.status;
  if (q.status === "error")
    return (
      <button type="button" className="pill" onClick={q.retry}>
        Read her budget again
      </button>
    );
  return (
    <div className="av-purse" aria-busy={!s}>
      <Link to="/budget">
        <b>{s ? units(s.revoked ? 0n : s.caps.perDay - s.spentToday, 2) : null}</b>
        <span>USDC left today</span>
      </Link>
      {s ? <StopButton small budgetId={budgetId} owner={s.owner} balance={s.balance} health={health} revoked={s.revoked} /> : null}
    </div>
  );
}

const EVENTS = (chatRun?.data.events ?? []) as ChatEvent[];
const PACE: Partial<Record<ChatEvent["event"], number>> = { text: 500, tool_call: 380, tool_result: 620, tx: 320 };
/** Her last real session, played back a step at a time. The steps, answers and transactions are the recorded ones; only the waiting is shorter. */
function usePlayback() {
  const reduce = useReducedMotion();
  const [n, setN] = useState(-1);
  useEffect(() => {
    if (n < 0 || n >= EVENTS.length) return;
    const t = setTimeout(() => setN((x) => x + 1), PACE[EVENTS[n].event] ?? 60);
    return () => clearTimeout(t);
  }, [n]);
  const turns = useMemo(() => (n < 0 ? [] : EVENTS.slice(0, n).reduce(apply, [{ role: "user", text: chatRun?.data.message, parts: [] }] as Turn[])), [n]);
  return { turns, on: n >= 0, end: n >= EVENTS.length, play: () => setN(reduce ? EVENTS.length : 0), skip: () => setN(EVENTS.length) };
}

function Connect({ health }: { health: ReturnType<typeof useHealth> }) {
  return (
    <Drawer label="Talk to her live" title="Talk to her live">
      <p>Ava thinks with Claude, so she needs one key.</p>
      <h3>Put it in .env</h3>
      <div className="term">
        <code>ANTHROPIC_API_KEY=</code>
        <Copy text="ANTHROPIC_API_KEY=" label="Copy the name" />
      </div>
      <h3>Start her server</h3>
      <div className="term">
        <code>pnpm start</code>
        <Copy text="pnpm start" label="Copy command" />
      </div>
      <p>{health.state === "up" ? "Her server is running, without the key." : API ? `No server answered at ${API}.` : "This copy of the site runs without her server."}</p>
      <button type="button" className="btn btn-outline" onClick={health.recheck}>
        Check again
      </button>
    </Drawer>
  );
}

export function AppChat() {
  const health = useHealth();
  const reduce = useReducedMotion();
  const [params] = useSearchParams();
  const asked = params.get("prompt") ?? "";
  const [input, setInput] = useState(asked);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<string>();
  const endRef = useRef<HTMLDivElement>(null);
  const tape = usePlayback();
  const up = health.state === "up";
  const ready = up && health.health.anthropic === "ready";
  const budgetId = up ? (health.health.contracts?.budget ?? AVA_BUDGET) : AVA_BUDGET;
  const log = turns.length ? turns : tape.turns;

  useEffect(() => {
    if (log.length) endRef.current?.scrollIntoView({ block: "end", behavior: reduce ? "auto" : "smooth" });
  }, [log, reduce]);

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
  const talking = log.length > 0;
  return (
    <div className="av" data-talking={talking || undefined}>
      <aside className="av-side" aria-label="Ava">
        <motion.div className="av-body" initial={reduce ? false : { y: 26, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 200, damping: 24 }}>
          <Standing bust={bustOf("Ava")!} />
        </motion.div>
        <Purse budgetId={budgetId} health={health} />
      </aside>
      <section className="av-main" aria-label="Chat with Ava">
        {talking ? (
          <div className="av-log" aria-live="polite">
            {turns.length ? null : (
              <p className="av-tape">
                <span className="chip chip-solid">Recorded {at ? dayLabel(at) : ""}</span>
                {tape.end ? (
                  <button type="button" className="pill" onClick={tape.play}>
                    Play again
                  </button>
                ) : (
                  <button type="button" className="pill" onClick={tape.skip}>
                    Show it all
                  </button>
                )}
              </p>
            )}
            {log.map((t, i) => (
              <Said key={i} turn={t} />
            ))}
            <div ref={endRef} className="av-end" />
          </div>
        ) : health.state === "checking" ? null : ready ? (
          <h2 className="av-ask">What do you need done?</h2>
        ) : (
          <div className="av-off">
            {asked ? <p className="av-you">{asked}</p> : null}
            <h2 className="av-ask">{asked ? "I need a key first." : "Watch her last job."}</h2>
            <div className="av-act">
              {EVENTS.length ? (
                <button type="button" className="btn btn-primary btn-xl" onClick={tape.play}>
                  <Icon name="play" size={20} weight="bold" /> Play it
                </button>
              ) : null}
              <Connect health={health} />
            </div>
            {EVENTS.length ? <p className="av-tape"><span className="chip chip-solid">Recorded {at ? dayLabel(at) : ""}</span></p> : null}
          </div>
        )}
        {ready ? (
          <>
            <form
              className="av-form"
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
                rows={talking ? 1 : 3}
                value={input}
                placeholder="Find three quotes about fees…"
                disabled={busy}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              <button type="submit" className="btn btn-primary av-send" aria-label="Send" disabled={busy || !input.trim()}>
                <Icon name="send" size={22} weight="bold" />
              </button>
            </form>
            {talking ? null : (
              <div className="av-try">
                {SUGGEST.map(([label, full]) => (
                  <button key={label} type="button" className="pill" onClick={() => send(full)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : null}
      </section>
      <span className="av-chip" aria-hidden="true">
        <Avatar name="Ava" size={44} />
      </span>
    </div>
  );
}
