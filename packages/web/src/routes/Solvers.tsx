/** /solvers: three blocks, the best three standing on them by swaps won. Press the button and your browser becomes one, on the real testnet. */
import { useRef, type ReactNode } from "react";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import type { GuestStep, GuestUpdate } from "@jari/solver-sdk";
import { agentsByRole, intents, Role, useChain, type AgentRow } from "../data/chain";
import { STEPS, guestName, useGuestSolver, type GuestState } from "../data/guest";
import { STRANGER, STRANGER_DARK, bustOf } from "../ui/art";
import { Broken, Details, plain } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Rail } from "../ui/Rail";
import { Standing } from "../ui/Standing";
import { Addr, Avatar, BtnIco, Copy, heads, Icon, TeamRun, TxLink } from "../ui/primitives";
import { units, unixDate } from "../data/format";
import { D, REC_INTENTS, tokenName } from "../data/recorded";

const ARGS: Record<string, string> = Object.values(REC_INTENTS).reduce((a, r) => ({ ...a, ...(r.solverArgs ?? {}) }), {} as Record<string, string>);
const DOING: Record<GuestStep, string> = {
  wallets: "Making two wallets",
  register: "Signing up",
  post: "Posting a 20 XLM swap",
  route: "Searching every pool",
  bid: "Bidding",
  window: "Waiting for other bids",
  settle: "Settling",
};
const DID: Record<GuestStep, string> = { wallets: "Wallets", register: "Signed up", post: "Swap posted", route: "Best route", bid: "Bid", window: "Won", settle: "Settled" };
const usdc = (v: unknown) => `${units(v as bigint, 4)} USDC`;
function said(step: GuestStep, u: GuestUpdate): string {
  if (step === "wallets") return "Funded by Friendbot";
  if (step === "register") return u.txs?.length ? "On the public registry" : "Already registered";
  if (step === "post") return `Swap ${u.intent}, at least ${usdc(u.floor)}`;
  if (step === "route") return `${usdc(u.expected)}, ${u.pools} pools`;
  if (step === "bid") return usdc(u.promised);
  if (step === "window") return `${u.bids} ${u.bids === 1 ? "bid" : "bids"}`;
  return "Trader and solver paid";
}

/** Your own run: you, large, and one rail that grows a seventh with every step that lands. */
function Run({ st, run, name }: { st: GuestState; run: () => void; name: string }) {
  const reduce = useReducedMotion();
  const n = STEPS.filter((s) => st.done[s]).length;
  const now = STEPS.find((s) => !st.done[s]) ?? "settle";
  const r = st.result;
  return (
    <motion.section className="sv-run" data-phase={st.phase} aria-label="Your solver" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0 } }}>
      <Standing bust={STRANGER} className="sv-you" />
      <div className="sv-say">
        <p className="sv-secs">
          {name} <b>{st.secs} s</b>
          {st.cost ? (
            <>
              Network fee <b>{units(st.cost, 1)} XLM</b>
            </>
          ) : null}
        </p>
        {st.phase === "error" ? (
          <div role="alert">
            <h2>{plain(st.error ?? "")}</h2>
            <Details error={st.error ?? ""} />
          </div>
        ) : r ? (
          <h2 className="sv-won">
            +{units(r.receipt.solverOut, 5)} <small>USDC earned</small>
          </h2>
        ) : (
          <h2 aria-live="polite">{DOING[now]}</h2>
        )}
        <Rail kind="white" share={Math.max(0.05, n / STEPS.length)} />
        <ol className="sv-did">
          {STEPS.filter((s) => st.done[s]).map((s) => {
            const u = st.done[s]!;
            const tx = u.txs?.[u.txs.length - 1];
            return (
              <motion.li key={s} initial={reduce ? false : { opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}>
                <b>{DID[s]}</b>
                <span>{said(s, u)}</span>
                {tx ? <TxLink hash={tx.hash} label="Open" /> : null}
              </motion.li>
            );
          })}
          {r ? (
            <li>
              <b>Trader</b>
              <span>+{units(r.receipt.userOut - r.receipt.reference, 5)} USDC over the {units(r.receipt.reference, 4)} one pool pays</span>
            </li>
          ) : null}
        </ol>
        {st.phase !== "running" ? (
          <div className="sv-act">
            {r ? (
              <Link to={`/swap/${r.intent}`} className="btn btn-primary btn-xl">
                Open the swap <BtnIco />
              </Link>
            ) : null}
            <button type="button" className={`btn btn-xl ${r ? "btn-outline" : "btn-primary"}`} onClick={run}>
              {r ? "Run another" : "Try again"}
            </button>
          </div>
        ) : null}
      </div>
    </motion.section>
  );
}

function Step({ r, place }: { r?: AgentRow; place: 1 | 2 | 3 }) {
  const reduce = useReducedMotion();
  const bust = r ? (bustOf(r.info.name) ?? STRANGER_DARK) : STRANGER_DARK;
  return (
    <li className="sv-step" data-place={place} aria-busy={!r}>
      <motion.span className="sv-bust" initial={reduce || !r ? false : { y: -60, opacity: 0 }} animate={{ y: 0, opacity: r ? 1 : 0.15 }} transition={{ type: "spring", stiffness: 260, damping: 18, delay: (3 - place) * 0.12 }}>
        <img src={bust.src} alt="" width={bust.w} height={bust.h} />
      </motion.span>
      {r ? (
        <p>
          <b>{r.rep.wins}</b>
          <span>{r.rep.wins === 1 ? "win" : "wins"}</span>
          <strong>{r.info.name}</strong>
          {r.info.runByTeam ? <TeamRun /> : <span className="chip chip-team">outside</span>}
        </p>
      ) : null}
    </li>
  );
}

const Term = ({ code }: { code: string }) => (
  <div className="term">
    <code>{code}</code>
    <Copy text={code} label="Copy command" />
  </div>
);
const OWN = `git clone <repo> jari && cd jari && pnpm install && pnpm build
stellar keys generate my-solver --network testnet --fund
stellar contract invoke --id ${D.contracts.registry.contract} \\
  --source my-solver --network testnet -- \\
  register --who my-solver --role 1 --name "My solver" \\
  --endpoint '""' --model graph --price 0 --run_by_team false
pnpm solver --identity my-solver --name "My solver" --strategy graph`;

/** Most wins first. A tie goes to whoever we do not run. */
const rank = (a: AgentRow, b: AgentRow) => b.rep.wins - a.rep.wins || Number(a.info.runByTeam) - Number(b.info.runByTeam) || Number(a.info.registeredAt - b.info.registeredAt);

export function Solvers() {
  const q = useChain(`agents:${Role.Solver}`, () => agentsByRole(Role.Solver));
  const iq = useChain("intents", intents);
  const { st, run, address } = useGuestSolver();
  const top = useRef<HTMLDivElement>(null);
  const rows = [...(q.data ?? [])].sort(rank);
  const wins = rows.reduce((a, r) => a + r.rep.wins, 0);
  const missed = rows.reduce((a, r) => a + r.rep.defaults, 0);
  const outside = rows.filter((r) => !r.info.runByTeam).length;
  /** What each solver added for traders over the market price, per token it delivered. */
  const added = (who: string) => {
    const m = new Map<string, bigint>();
    for (const i of iq.data?.swaps ?? []) if (i.winner === who && i.status === "Settled") m.set(i.tokenOut, (m.get(i.tokenOut) ?? 0n) + i.userOut - i.reference);
    return [...m].map(([t, v]) => `${units(v, v < 1_000_000n ? 5 : 2)} ${tokenName(t)}`).join(", ") || "Nothing yet";
  };
  const go = () => {
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    void run();
  };
  if (q.status === "error") return <Broken error={q.error} retry={q.retry} />;
  return (
    <div className="sv" id="race" ref={top}>
      <AnimatePresence mode="wait" initial={false}>
        {st.phase === "idle" ? (
          <motion.section key="pod" className="sv-pod" aria-label="The best three" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
            <header className="sv-head">
              <h1>
                Find a better price. <br />
                Get paid.
              </h1>
              <button type="button" className="btn btn-primary btn-xl" onClick={go}>
                Run a solver <BtnIco />
              </button>
            </header>
            <dl className="sv-nums">
              <div>
                <dd>{q.status === "ok" ? wins : null}</dd>
                <dt>Swaps won</dt>
              </div>
              <div>
                <dd>{q.status === "ok" ? missed : null}</dd>
                <dt>Missed</dt>
              </div>
            </dl>
            <div className="sv-stage">
              <picture>
                <source media="(max-width: 767px)" srcSet="/art/podium-tall.webp" />
                <img className="sv-blocks" src="/art/podium.webp" alt="" width={2880} height={1100} />
              </picture>
              <ol>{([2, 1, 3] as const).map((p) => (q.status === "ok" && !rows[p - 1] ? null : <Step key={p} place={p} r={rows[p - 1]} />))}</ol>
            </div>
          </motion.section>
        ) : (
          <Run key="run" st={st} run={() => void run()} name={guestName(address)} />
        )}
      </AnimatePresence>
      <nav className="sv-more" aria-label="More about solvers">
        <Drawer label={q.status === "ok" ? `All ${rows.length}` : "All"} title="Solvers" wide>
          <div className="table-wrap">
            <table className="table" style={heads("Solver", "Searches", "Wins", "Missed", "Won for traders")}>
              <thead>
                <tr>
                  <th>Solver</th>
                  <th>Searches</th>
                  <th className="r">Wins</th>
                  <th className="r">Missed</th>
                  <th className="r">Won for traders</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.info.who}>
                    <td>
                      <span className="cell-link">
                        <Avatar name={r.info.name} size={40} />
                        <span>
                          <strong>{r.info.name}</strong> {r.info.runByTeam ? <TeamRun /> : <span className="chip chip-team">outside</span>}
                          <br />
                          <Addr a={r.info.who} plain copy /> <span className="nowrap">since {unixDate(r.info.registeredAt).slice(0, 10)}</span>
                        </span>
                      </span>
                    </td>
                    <td>{ARGS[r.info.name] ?? r.info.model}</td>
                    <td className="r mono">{r.rep.wins}</td>
                    <td className="r mono">{r.rep.defaults}</td>
                    <td className="r mono">{iq.status === "ok" ? added(r.info.who) : "Reading"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Drawer>
        <Drawer label="From a terminal" title="From a terminal">
          <p>The same run as the button. No key, no wallet.</p>
          <Term code="pnpm solver:try" />
          <h3>Keep one running</h3>
          <p>Your key stays in the stellar CLI keystore.</p>
          <Term code={OWN} />
          <h3>Look, don't bid</h3>
          <Term code="pnpm solver --identity my-solver --intent 0 --plan-only" />
          <h3>How it searches</h3>
          <Facts
            rows={[
              ["direct", "Only the swap's own path"],
              ["split", "That path plus the best one and two pool routes, over up to 4 parts. Hana uses it"],
              ["graph", "Every route up to 3 pools long, over up to 4 parts. Dul uses it"],
            ]}
          />
        </Drawer>
        <Drawer label="Rules" title="Rules">
          <Facts
            rows={
              [
                ["You earn", "A share of what you add above the market price. Add nothing, earn nothing"],
                ["A bad route", "The whole settle is undone and nobody loses money"],
                ["Win, then vanish", "It is written down as a miss, on chain, under your name"],
                ["Who can join", `Anyone with a Stellar key. ${outside} here ${outside === 1 ? "is" : "are"} not run by us`],
              ] as [string, ReactNode][]
            }
          />
        </Drawer>
        <Link to="/swap#yield" className="pill">
          Open swaps <Icon name="arrow" size={18} />
        </Link>
      </nav>
    </div>
  );
}
