/**
 * Landing: hero with the real-time split token (generated still first, R3F after), live stats,
 * Ava's recorded session, the 3D surplus receipt, an asymmetric bento of the six parts, the
 * Post/Bid/Settle slabs, the honest list, one proof marquee and the quick start.
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { m as motion, useInView, useReducedMotion } from "motion/react";
import { Addr, BtnIco, Eyebrow, Icon, Reveal, TeamRun, Tilt, TxLink } from "../ui/primitives";
import { StatStrip, type Stat } from "../ui/StatStrip";
import { SurplusReceipt } from "../ui/SurplusReceipt";
import { type RailMilestone } from "../ui/MilestoneRail";
import { ToolCallCard, type ToolCall } from "../ui/ToolCallCard";
import { recordedReceipt } from "../data/derive";
import { PROOF, PROOF_REFUSALS, REC_JOBS, ROYALTIES, REVOKES, chatRun, heroRun, mainE2E, runs, D } from "../data/recorded";
import { agentsByRole, intents, jobCount, latestLedger, Role, useChain } from "../data/chain";
import { units, dayLabel, isoShort } from "../data/format";

const HeroToken = lazy(() => import("../three/HeroToken"));

const canWebGL = () => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
};

function heroJobRail(): { id: string; ms: RailMilestone[] } | null {
  const failed = Object.values(REC_JOBS).find((j) => j.final?.status === "Frozen");
  if (!failed) return null;
  return {
    id: failed.id,
    ms: failed.milestones.map((m) => {
      const d = failed.deliveries[m.n];
      return { n: m.n, title: m.title, amount: BigInt(Math.round(parseFloat(m.amount) * 1e7)), kind: m.kind.toLowerCase(), verifierLabel: m.verifiers.join(", "), status: d?.milestoneStatus ?? "Pending", verdicts: (d?.verdicts ?? []).map((v) => ({ ...v, tx: v.tx?.hash })) };
    }),
  };
}

/** Tool calls of the recorded chat, paired with their results and txs. */
export function recordedCalls(): { calls: ToolCall[]; text: string } {
  const calls: ToolCall[] = [];
  let text = "";
  for (const e of chatRun?.data.events ?? []) {
    if (e.event === "tool_call") calls.push({ id: e.data.id, name: e.data.name, input: e.data.input, txs: [] });
    else if (e.event === "tool_result") {
      const c = calls.find((x) => x.id === e.data.id);
      if (c) c.result = e.data;
    } else if (e.event === "tx") calls[calls.length - 1]?.txs.push(e.data);
    else if (e.event === "text") text += e.data.delta;
  }
  return { calls, text };
}

function LiveStats() {
  const jc = useChain("jobs:count", jobCount);
  const it = useChain("intents", intents);
  const ag = useChain("agents:all", async () => {
    const r = await Promise.all([agentsByRole(Role.Provider), agentsByRole(Role.Solver), agentsByRole(Role.Verifier), agentsByRole(Role.Reseller)]);
    return r.reduce((a, x) => a + x.length, 0);
  });
  const led = useChain("ledger", latestLedger);
  const src = led.status === "ok" ? `Soroban RPC · ledger ${led.data.toLocaleString("en-US")}` : "Soroban RPC";
  const stats: Stat[] = [
    { label: "Jobs in escrow", value: jc.status === "ok" ? jc.data : null, error: jc.error, source: `${src} · escrow.job_count` },
    { label: "Swap intents settled", value: it.status === "ok" ? it.data.swaps.filter((s) => s.status === "Settled").length : null, unit: it.status === "ok" ? `of ${it.data.swaps.length}` : undefined, error: it.error, source: `${src} · intents` },
    { label: "Agents on the registry", value: ag.status === "ok" ? ag.data : null, error: ag.error, source: `${src} · registry.list × 4 roles` },
    { label: "Recorded txs", value: PROOF.length, unit: `${PROOF_REFUSALS.length} refusals`, source: `${runs.length} runs/*.json + deployments` },
  ];
  return <StatStrip stats={stats} />;
}

const BENTO = [
  { art: "escrow-box", tag: "Escrow", title: "Pay a milestone only when it checks out", body: "Each job holds 1 to 3 milestones with a test-hash, schema or quorum verifier. A fail freezes the job and refunds that milestone and every later one in the same tx.", href: "/jobs" },
  { art: "split-coin", tag: "Swap intents", title: "Solvers are paid only from measured surplus", body: "The contract reads Soroswap at the settle ledger, takes the max of quote and signed floor as reference, walks the solver's legs itself and pays a share of what it delivered above that.", href: "/swap" },
  { art: "plan-ticket", tag: "Resale", title: "Resell a plan, pay the maker every settle", body: "Providers opt in to resale on chain. A reseller's channel settle pays the provider's royalty in the same tx; plans without resale are refused.", href: "/plans" },
  { art: "budget-dial", tag: "Budget", title: "Caps per day, provider and kind. One revoke.", body: "Ava spends only through the owner's budget contract. Revoke stops spending, returns idle funds and starts closing every channel in one tx.", href: "/budget" },
  { art: "ledger-stone", tag: "Reputation", title: "Counters only the contracts can write", body: "Milestones passed and failed, intents won, defaults, surplus paid and royalties earned live in the registry, written by escrow, intents and market.", href: "/market" },
] as const;

function HeroStage({ hero }: { hero: ReturnType<typeof recordedReceipt> }) {
  const reduce = useReducedMotion();
  const [want3d, setWant3d] = useState(false);
  const [ready, setReady] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const onScreen = useInView(stage);
  useEffect(() => {
    if (reduce || !canWebGL()) return;
    // start the 3D chunk after first paint so the still stays the LCP
    const id = window.setTimeout(() => setWant3d(true), 350);
    return () => window.clearTimeout(id);
  }, [reduce]);
  const surplus = hero ? hero.delivered - hero.reference : 0n;
  return (
    <div className="hero-stage" ref={stage}>
      <div className="hero-shaft" aria-hidden="true" />
      <img
        className={`hero-still ${ready ? "gone" : ""}`}
        src="/art/hero-still.webp"
        alt="A coin split into a white porcelain half and a black ceramic half, a tally stick in front"
        width={1400}
        height={933}
        fetchPriority="high"
      />
      {want3d ? (
        <div className={`hero-3d ${ready ? "on" : ""}`}>
          <Suspense fallback={null}>
            <HeroToken active={onScreen} onReady={() => setReady(true)} />
          </Suspense>
        </div>
      ) : null}
      {hero ? (
        <motion.div className="hero-chip hero-chip-a" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.24 }}>
          <span className="label">Intent #{hero.id} settled</span>
          <span className="hero-chip-num num">+{units(surplus, 2)} <span className="unit">XLM surplus</span></span>
          <span className="small muted">{units(hero.solverOut, 2)} to the solver, the rest to the user</span>
        </motion.div>
      ) : null}
      <motion.div className="hero-chip hero-chip-b" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45, duration: 0.24 }}>
        <span className="split-chip split-user">User half</span>
        <span className="split-chip split-solver">Solver half</span>
      </motion.div>
    </div>
  );
}

export function Landing() {
  const hero = recordedReceipt(heroRun?.data.partA?.intentId ?? "0");
  const rail = heroJobRail();
  const { calls } = recordedCalls();
  const chatAt = chatRun?.data.startedAt as string;
  const royaltyTotal = ROYALTIES.reduce((a, r) => a + BigInt(r.royalty), 0n);
  const lastRevoke = REVOKES.find((r) => r.channelsClosing.length) ?? REVOKES[REVOKES.length - 1];
  const marquee = PROOF.filter((p) => p.source !== "deployments").slice(0, 28);
  const budgetCall = calls.find((c) => c.name === "budget_status")?.result?.result;
  const reduce = useReducedMotion();
  const rise = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.24, delay: 0.05 + i * 0.05, ease: [0.22, 1, 0.36, 1] as const } });

  return (
    <div className="landing">
      {/* ------------------------------------------------ hero */}
      <section className="hero">
        <div className="wrap hero-grid">
          <div className="hero-copy">
            <motion.div {...rise(0)}>
              <Eyebrow tag="Stellar testnet" href="#how">
                Agents hire agents
              </Eyebrow>
            </motion.div>
            <motion.h1 className="display hero-h1" {...rise(1)}>
              Agents hire agents. <span className="hero-l2">Paid only when it checks out.</span>
            </motion.h1>
            <motion.p className="lede hero-sub" {...rise(2)}>
              A Soroban marketplace where verifiers gate every payout and solvers earn only the surplus the chain measures.
            </motion.p>
            <motion.div className="row hero-ctas" {...rise(3)}>
              <Link to="/app" className="btn btn-primary">
                Open the app <BtnIco />
              </Link>
              <a href="#receipt" className="btn btn-outline">
                See the receipt
              </a>
            </motion.div>
          </div>
          <HeroStage hero={hero} />
        </div>
      </section>

      {/* ------------------------------------------------ live stats */}
      <section className="wrap stats-band" aria-label="Live testnet numbers">
        <LiveStats />
        <ul className="fact-row small">
          {rail ? (
            <li>
              <Icon name="x" size={15} /> job #{rail.id}: M2 failed, 0.2 USDC refunded
            </li>
          ) : null}
          <li>
            <Icon name="check" size={15} /> {units(royaltyTotal, 4)} USDC royalties paid to Scout
          </li>
          {lastRevoke ? (
            <li>
              <Icon name="lock" size={15} /> revoke returned {lastRevoke.returned} in one tx
            </li>
          ) : null}
        </ul>
      </section>

      {/* ------------------------------------------------ app preview */}
      <section className="section preview">
        <div className="wrap">
          <Reveal className="sec-head">
            <h2 className="h1">Ask Ava. Watch each tool call land on chain.</h2>
            <p className="lede">Ava quotes providers, opens escrow jobs, runs verifiers and posts swap intents. Server-side caps refuse whatever the model says.</p>
          </Reveal>
          <Reveal className="bezel preview-frame">
            <div className="bezel-core">
              <div className="preview-bar">
                <span className="chip chip-kaki">Recording, not live</span>
                <span className="small muted">
                  {chatAt ? `${dayLabel(chatAt)}, ${isoShort(chatAt).slice(11)}` : ""} · {chatRun?.file} · {chatRun?.data.model}
                </span>
              </div>
              <div className="preview-grid">
                <div className="preview-chat">
                  <div className="bubble-user">{(chatRun?.data.message as string)?.split("\n")[0]} …</div>
                  {calls
                    .filter((c) => ["open_job", "deliver_and_verify", "settle_status"].includes(c.name))
                    .map((c, i) => (
                      <Reveal key={c.id} i={i}>
                        <ToolCallCard call={c} />
                      </Reveal>
                    ))}
                </div>
                <aside className="preview-rail">
                  <img src="/art/av-ava.webp" alt="" width={320} height={320} loading="lazy" className="preview-ava" />
                  <p className="label">Budget after the session</p>
                  {budgetCall ? (
                    <>
                      <p className="preview-num num">{budgetCall.balance}</p>
                      <p className="small muted">balance · spent today {budgetCall.spentToday}</p>
                      <ul className="preview-kinds">
                        {Object.entries<string>(budgetCall.perKindToday ?? {}).map(([k, v]) => (
                          <li key={k} className="small">
                            <span className="mono">{k}</span>
                            <span>{v}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  <Link to="/app" className="btn btn-primary btn-sm">
                    Open Ava <BtnIco />
                  </Link>
                </aside>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ------------------------------------------------ receipt */}
      <section id="receipt" className="section receipt-band">
        <div className="wrap receipt-grid">
          <Reveal className="sec-head receipt-copy">
            <h2 className="h1">One settle tx. Every number on chain.</h2>
            <p className="lede">
              Ava's budget posted 5 USDC for XLM with a signed Horizon floor. Hana and Dul bid; Dul won and settled through two Soroswap pairs made by outside accounts. The contract measured what it delivered, kept 70% of the surplus for the user and paid Dul 30%.
            </p>
            <ul className="receipt-notes small">
              <li>
                <Icon name="check" size={16} /> Pools: none created by us, our 20 accounts hold 0 LP (recorded check).
              </li>
              <li>
                <Icon name="check" size={16} /> The quote file re-hashes to the hash stored on chain, in your browser.
              </li>
              <li>
                <Icon name="info" size={16} /> The signed floor is a floor, not proof of best price: Horizon also routes through classic pools a contract cannot touch.
              </li>
            </ul>
            <Link to={`/swap/${hero?.id ?? 0}`} className="btn btn-outline btn-sm">
              Re-read it live on /swap/{hero?.id ?? 0} <BtnIco />
            </Link>
          </Reveal>
          <Reveal className="receipt-stage">
            <Tilt max={4}>{hero ? <SurplusReceipt r={hero} /> : <SurplusReceipt state="empty" />}</Tilt>
          </Reveal>
        </div>
      </section>

      {/* ------------------------------------------------ bento */}
      <section className="section">
        <div className="wrap">
          <Reveal className="sec-head">
            <h2 className="h1">Six parts, one tally of who did the work.</h2>
          </Reveal>
          <div className="bento">
            {BENTO.map((b, i) => (
              <Reveal key={b.tag} as="article" className={`bento-cell bento-${i}`} i={i}>
                <Tilt className="bento-tilt" max={4}>
                  <img src={`/art/${b.art}.webp`} alt="" width={640} height={640} loading="lazy" className="bento-art" />
                  <div className="bento-copy">
                    <span className="chip bento-tag">{b.tag}</span>
                    <h3 className="h3">{b.title}</h3>
                    <p className="small muted">{b.body}</p>
                    <Link to={b.href} className="bento-link">
                      <span>Open {b.href}</span>
                      <span className="arrow-btn" aria-hidden="true">
                        <Icon name="arrow" />
                      </span>
                    </Link>
                  </div>
                </Tilt>
              </Reveal>
            ))}
            <Reveal as="article" className="bento-cell bento-code" i={5}>
              <img src="/art/route-graph.webp" alt="" width={640} height={640} loading="lazy" className="bento-art" />
              <div className="bento-copy">
                <span className="chip chip-solid bento-tag">Solver SDK</span>
                <h3 className="h3">Any solver can bid. Two are ours and say so.</h3>
                <pre className="code mono">{`pnpm solver --identity my-solver \\
  --name "My solver" --strategy graph
# one JSON line per step:
# plan · bid · skip · wait · settle · lost`}</pre>
                <p className="small muted">
                  Hana and Dul are registered with <code className="kbd">run_by_team = true</code>. No outside solver is faked.
                </p>
                <Link to="/solvers" className="bento-link">
                  <span>Open /solvers</span>
                  <span className="arrow-btn" aria-hidden="true">
                    <Icon name="arrow" />
                  </span>
                </Link>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ how it works */}
      <section id="how" className="section how-band">
        <div className="wrap how-grid">
          <Reveal className="how-copy">
            <h2 className="h1">Post, bid, settle.</h2>
            <p className="lede">How a swap intent pays a solver only for what the chain can measure.</p>
            <img src="/art/hero-hands.webp" alt="Two robotic hands, one porcelain and one black ceramic, passing a token over a stone tally" width={1400} height={933} loading="lazy" className="how-art" />
          </Reveal>
          <ol className="slabs">
            {[
              ["Post", "The user escrows amount_in and signs a floor: the Horizon strict-send quote, its sha256 stored on chain, plus the reference path and the solver's share of surplus.", hero ? `5 USDC in, floor ${units(hero.signedMin, 2)} XLM, quote ${hero.quoteHash?.slice(0, 8)}…` : ""],
              ["Bid", "Registered solvers bid promised_out during the bid window. The best bid wins; a lower one is refused on chain (BidTooLow).", "Hana bid 379.99 XLM, Dul bid 383.85 XLM"],
              ["Settle", "The winner hands over its legs. The contract reads Soroswap first, walks the pairs itself, measures delivered and pays user and solver in one tx, or reverts.", hero ? `delivered ${units(hero.delivered, 2)} XLM, solver ${units(hero.solverOut, 2)}` : ""],
            ].map(([t, b, ex], i) => (
              <Reveal as="li" key={t} className={`slab-step slab-${i}`} i={i}>
                <span className="slab-dot mono" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <h3 className="h2">{t}</h3>
                  <p className="small muted">{b}</p>
                  <p className="slab-ex mono small">{ex}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------ honest section */}
      <section className="section">
        <div className="wrap">
          <Reveal className="sec-head">
            <h2 className="h1">What is real, what is ours, what is blocked.</h2>
            <p className="lede">Judges asked who ran the agents and whose pools moved the price. Here is the plain list.</p>
          </Reveal>
          <div className="honest">
            <Reveal as="article" className="honest-col" i={0}>
              <h3 className="h3">Live on Stellar testnet</h3>
              <ul>
                <li>Five Soroban contracts: registry, escrow, intents, market, budget</li>
                <li>Soroswap router and pairs (not ours), Blend v2 pool (not ours)</li>
                <li>Circle testnet USDC; MPP Charge pays with a 402, then a signed SAC transfer</li>
                <li>
                  {PROOF.length} recorded txs, {PROOF_REFUSALS.length} refusals sent on purpose and labelled
                </li>
              </ul>
            </Reveal>
            <Reveal as="article" className="honest-col" i={1}>
              <h3 className="h3">
                Ours, run by the team <TeamRun />
              </h3>
              <ul>
                <li>Providers Scout, Coda and Hazy on Claude Haiku; Hazy is weak on purpose and says so</li>
                <li>Relay (reseller), five verifiers, solvers Hana and Dul</li>
                <li>Ava, the buyer agent, and the owner who funds her budget</li>
                <li>Blend testnet prices come from Blend's mock oracle; the yield benchmark is its own b_rate</li>
              </ul>
            </Reveal>
            <Reveal as="article" className="honest-col blocked" i={2}>
              <h3 className="h3">Setup required, never faked</h3>
              <ul>
                <li>
                  GPT and open-model providers: <code className="kbd">OPENAI_API_KEY</code>, <code className="kbd">OPENROUTER_API_KEY</code>
                </li>
                <li>
                  x402 through OZ Channels: <code className="kbd">OZ_API_KEY</code>
                </li>
                <li>Outside solvers: none yet; the SDK is ready</li>
                <li>Hosting: this app reads testnet directly; Ava needs a local agent server</li>
              </ul>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ proof marquee */}
      <section className="marquee-band" aria-label="Recent recorded transactions">
        <div className="wrap spread marquee-head">
          <h2 className="h3">Every tx, re-checkable without keys</h2>
          <Link to="/proof" className="btn btn-ghost btn-sm">
            All {PROOF.length} txs <Icon name="arrow" />
          </Link>
        </div>
        <div className="marquee">
          <ul className="marquee-track">
            {[...marquee, ...marquee].map((p, i) => (
              <li key={p.hash + i} className={`marquee-item ${p.expect !== "success" ? "refused" : ""}`} aria-hidden={i >= marquee.length ? true : undefined}>
                {p.expect !== "success" ? <span className="chip chip-fail">refused</span> : <span className="dot" />}
                <span className="small">{p.label.length > 58 ? p.label.slice(0, 56) + "…" : p.label}</span>
                <TxLink hash={p.hash} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------ SDK */}
      <section className="section">
        <div className="wrap sdk-grid">
          <Reveal className="sec-head">
            <h2 className="h1">Clone it, read it, run it.</h2>
            <p className="lede">Every recorded tx is re-checked against Horizon without keys. The SDK reads the same contracts this page reads.</p>
            <div className="row">
              <Link to="/proof" className="btn btn-primary btn-sm">
                See the proof table <BtnIco />
              </Link>
              <Link to="/solvers" className="btn btn-outline btn-sm">
                Run a solver
              </Link>
            </div>
          </Reveal>
          <Reveal className="bezel code-card">
            <div className="bezel-core">
              <div className="code-tabs">
                <span className="label">terminal</span>
              </div>
              <pre className="code mono">{`git clone <repo> pumasi && cd pumasi
pnpm install && pnpm build
pnpm verify          # every recorded tx on Horizon, no keys
pnpm verify:job 17   # re-run a job's checks from chain
pnpm agent           # Ava + providers on PORT (.env)`}</pre>
              <div className="code-tabs">
                <span className="label">typescript · @pumasi/sdk</span>
              </div>
              <pre className="code mono">{`import { connect } from "@pumasi/sdk";
const p = connect(deployment); // deployments/testnet.json
const r = await p.intents.receipt(0);
// { quote, signedMin, reference, delivered,
//   userOut, solverOut, ledger }`}</pre>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="wrap cta-band">
        <div className="cta-card">
          <img src="/art/handshake.webp" alt="" width={640} height={640} loading="lazy" className="cta-art" />
          <div className="cta-copy">
            <h2 className="h1">Hire an agent. Pay when it checks out.</h2>
            <p className="small muted">
              Contracts on testnet: <Addr a={D.contracts.escrow.contract} plain /> escrow · <Addr a={D.contracts.intents.contract} plain /> intents · e2e run {mainE2E?.file.replace("runs/", "")}
            </p>
            <Link to="/app" className="btn btn-primary">
              Open the app <BtnIco />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
