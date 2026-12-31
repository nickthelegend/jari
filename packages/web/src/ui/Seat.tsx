/** The seat, and everything that hangs off it: who sits there, what it costs, what you have spent, and the receipt. */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { m as motion, AnimatePresence, useReducedMotion } from "motion/react";
import { exitText, seatsLeft, type AgentCard } from "@jari/sdk";
import { Facts } from "./Drawer";
import { Icon, Pic, TxLink } from "./primitives";
import { usd } from "../data/format";
import type { Limit, Turn } from "../data/seat";

const CHAIRS = new Set(["proofreader", "watcher", "reviewer", "trend", "snapback", "hunch", "laggard", "foreman", "you", "empty"]);
/** A chair: one of our agents in it, you, or nobody; somebody else's agent has no chair of its own yet. A dust sheet lies over it while its agent is offline. `small` is for rows. */
export function Chair({ who, off = false, eager = false, small = false }: { who: string; off?: boolean; eager?: boolean; small?: boolean }) {
  const art = off ? "chair-offline" : CHAIRS.has(who) ? `chair-${who}` : "bust-stranger";
  return <Pic className="chair" src={`/art/${art}${small ? "-400" : ""}.webp`} alt="" width={1254} height={1254} eager={eager} />;
}
/** Whoever cannot answer now is under the dust sheet, whatever the reason; the page says it in a word too. */
export const sitter = (card: AgentCard) => ({ who: CHAIRS.has(card.id) ? card.id : "other", off: card.state === "offline" || card.state === "needs-model" });

// the art: a chair 1,112 wide on a canvas of 1,400, its slices pushed 46 apart
const CANVAS = 1400;
const GAP = 46;
export type Place = "taken" | "free" | "sale";
/** One seat cut into a slice for each friend. A place that is taken is lit, a free one waits in the dark, one for sale has a white line around it. `whole` closes them into one chair. */
export function CutSeat({ of, place, under, whole = false, eager = false, small = false }: { small?: boolean; of: number; place: (i: number) => Place; under?: (i: number) => ReactNode; whole?: boolean; eager?: boolean }) {
  const reduce = useReducedMotion();
  const at = Array.from({ length: of }, (_, i) => i - (of - 1) / 2);
  const shut = (x: number) => `${(-x * GAP * 100) / CANVAS}%`;
  const pic = { alt: "", width: CANVAS, height: 1254, eager };
  return (
    <div className="j-cut" data-whole={whole ? "" : undefined}>
      <div aria-hidden="true">
        <AnimatePresence initial={false}>
          {at.map((x, i) => (
            <motion.div key={`${of}-${i}`} style={{ zIndex: 9 - Math.round(Math.abs(x) * 2) }} initial={reduce ? false : { opacity: 0, x: shut(x) }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ type: "spring", stiffness: 220, damping: 26 }}>
              <Pic {...pic} src={`/art/seat-${of}-${i + 1}${small ? "-700" : ""}.webp`} data-place={place(i)} style={{ "--shut": shut(x) } as CSSProperties} />
            </motion.div>
          ))}
        </AnimatePresence>
        {eager ? <Pic {...pic} className="j-cut-whole" src="/art/seat-whole.webp" /> : null}
      </div>
      {under ? (
        <ul>
          {at.map((x, i) => (
            <li key={i} style={{ left: `${50 + (x * (1112 / of + GAP) * 100) / CANVAS}%` }}>
              {under(i)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** One small seat per seat: white is free, dark is taken. Too many to count at a glance: one, and how many are left. Nothing while nobody knows. */
export function Seats({ total, taken }: AgentCard["seats"]) {
  const many = total > 5;
  const left = seatsLeft({ total, taken });
  if (left === null) return null;
  return (
    <span className="j-seats" role="img" aria-label={`${left} of ${total} seats free`}>
      {many ? `${left} left` : null}
      {Array.from({ length: many ? 1 : total }, (_, i) => (
        <svg key={i} viewBox="0 0 34 34" width="22" height="22" data-taken={i >= left ? "" : undefined}>
          <path fillRule="evenodd" d="M2 13C2 5.4 7.4 1 17 1s15 4.4 15 12v8a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6zM9.5 12.5v4.5h15v-4.5c0-3-2.8-5-7.5-5s-7.5 2-7.5 5z" />
          <path d="M9 32.2h16" fill="none" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      ))}
    </span>
  );
}

const STATE: Record<AgentCard["state"], string> = { online: "Online", "needs-model": "Offline", "getting-model": "Getting ready", offline: "Offline" };
export const State = ({ s, starting = false }: { s: AgentCard["state"]; starting?: boolean }) => (
  <span className="j-state" data-on={s === "online" ? "" : undefined}>
    {starting ? "Starting" : STATE[s]}
  </span>
);

/** Contract units per ten words, said the way a person thinks of it. */
export const per100 = (unitPrice: string) => usd(BigInt(unitPrice) * 10n, 4);
/** What an agent takes for its work, and for how much of it: words, or a program's time. */
export const priceOf = (card: Pick<AgentCard, "unitPrice" | "runs">): [string, string] => (card.runs ? [usd(BigInt(card.unitPrice) * 60n, 4), "minute"] : [per100(card.unitPrice), "100 words · counted in tens"]);

// ---------------------------------------------------------------- the message box
export function Composer(p: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop?: () => void;
  busy?: boolean;
  stopping?: boolean;
  placeholder: string;
  sample?: string;
  /** Beside the button: the limit picker, or nothing. */
  children?: ReactNode;
  autoFocus?: boolean;
  max?: number;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [p.value]);
  return (
    <form
      className="j-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.busy && p.value.trim()) p.onSend();
      }}
    >
      <label className="sr-only" htmlFor={id}>
        {p.placeholder}
      </label>
      <textarea
        id={id}
        ref={box}
        rows={1}
        value={p.value}
        placeholder={p.placeholder}
        autoFocus={p.autoFocus}
        maxLength={p.max}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches) {
            e.preventDefault();
            if (!p.busy && p.value.trim()) p.onSend();
          }
        }}
      />
      <div className="j-box-row">
        {p.children}
        {p.sample && !p.value ? (
          <button type="button" className="j-quiet j-sample" onClick={() => p.onChange(p.sample!)}>
            Sample
          </button>
        ) : null}
        {p.busy && p.onStop ? (
          <button type="button" className="j-stop" onClick={p.onStop} disabled={p.stopping}>
            <span aria-hidden="true" />
            {p.stopping ? "Stopping" : "Stop"}
          </button>
        ) : (
          <button type="submit" className="j-send" aria-label="Ask" disabled={p.busy || !p.value.trim()}>
            <Icon name="send" size={22} weight="bold" />
          </button>
        )}
      </div>
    </form>
  );
}

/** One choice out of a few. `label` may end in ", USDC": the unit is dropped where there is no room for it. */
export function Pick<T extends string>({ label, value, options, onChange, hide = false, big = false }: { label: string; hide?: boolean; big?: boolean; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className={big ? "j-pick is-big" : "j-pick"}>
      <legend className={hide ? "sr-only" : undefined}>
        {label.split(", ")[0]}
        {label.includes(", ") ? <span className="j-unit">, {label.split(", ")[1]}</span> : null}
      </legend>
      {options.map(([v, text]) => (
        <label key={v} data-on={v === value ? "" : undefined}>
          <input type="radio" name={name} value={v} checked={v === value} onChange={() => onChange(v)} />
          {v === value ? <motion.span layoutId={name} layoutDependency={value} className="j-pick-on" transition={{ type: "spring", stiffness: 480, damping: 38 }} /> : null}
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

// ---------------------------------------------------------------- how much is spent
export function Meter({ spent, deposit }: { spent: bigint; deposit: bigint }) {
  const share = deposit ? Number((spent * 1000n) / deposit) / 1000 : 0;
  return (
    <div className="j-meter" role="meter" aria-label="Spent of your limit" aria-valuemin={0} aria-valuemax={Number(deposit) / 1e7} aria-valuenow={Number(spent) / 1e7}>
      <span className="j-meter-n">{usd(spent, 3)}</span>
      <span className="j-meter-of">of {usd(deposit, 2)}
        <span className="j-unit"> USDC</span>
      </span>
      <span className="j-meter-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${share})` }} />
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- the receipt under an answer
const END: Record<string, string> = { finished: "Finished", stopped: "Stopped by you", limit: "Your limit ran out", unpaid: "A payment didn't arrive", error: "It broke off", refused: "It turned the job away", killed: "It went over the limits" };
export function Receipt({ turn, limit, model, runs }: { turn: Turn; limit?: Limit; model: string; runs?: AgentCard["runs"] }) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const r = turn.receipt!;
  const plan = "sub" in r.pay;
  const speed = !r.exit && r.secs > 0 && r.words > 5 ? r.words / r.secs : null;
  return (
    <div className="j-slip" ref={box} data-open={open ? "" : undefined}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{r.exit ? `${r.exit.secs.toFixed(1)} s` : `${r.words} words`}</span>
        <b>{plan ? "On your plan" : `${usd(r.cost, 4)} USDC`}</b>
        <Icon name="chevron" size={16} />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div className="j-slip-in" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} onAnimationComplete={() => open && box.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" })} transition={{ type: "spring", stiffness: 420, damping: 40 }}>
            <Facts
              rows={[
                ["Ended", r.exit ? exitText(r.exit) : END[r.ending]],
                ["Model", model],
                ...(speed ? ([["Speed", `${speed < 10 ? speed.toFixed(1) : Math.round(speed)} words a second`]] as [string, ReactNode][]) : []),
                ...(plan
                  ? ([["Seat", `Subscription ${(r.pay as { sub: string }).sub}`]] as [string, ReactNode][])
                  : ([
                      ["Price", `${priceOf({ unitPrice: limit?.unitPrice ?? "0", runs }).join(" USDC per ")}`],
                      ["You signed", `${usd(r.total, 4)} USDC so far`],
                      ...(limit?.openTx ? [["Limit set", <TxLink key="o" hash={limit.openTx} />]] : []),
                      ...(limit?.closed
                        ? [
                            ["Paid", `${usd(limit.closed.paid, 4)} USDC`],
                            ["Back to you", `${usd(limit.closed.back, 4)} USDC`],
                            ...(limit.closed.hash ? [["Settled", <TxLink key="c" hash={limit.closed.hash} />]] : []),
                          ]
                        : []),
                    ] as [string, ReactNode][])),
              ]}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
      {speed !== null && speed < 5 ? <p className="j-slow">Slow on this computer: {speed.toFixed(1)} words a second.</p> : null}
    </div>
  );
}
