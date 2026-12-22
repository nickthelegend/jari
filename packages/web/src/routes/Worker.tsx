/** /market/:address: the worker, large, beside the wall their record is scratched on. Passes are strokes, failures are broken ones. */
import type { ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useParams } from "react-router";
import { StrKey } from "@stellar/stellar-sdk";
import { agentAnyRole, plans, useChain } from "../data/chain";
import { wall, type Sheet } from "../data/wall";
import { providerView } from "../data/derive";
import { STRANGER, bustOf } from "../ui/art";
import { Standing } from "../ui/Standing";
import { Broken } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Tally } from "../ui/Tally";
import { BtnIco, Copy, Icon, TeamRun } from "../ui/primitives";
import { units, unixDate } from "../data/format";
import { accountUrl } from "../data/recorded";
import { PaperTile } from "./Jobs";

const NO_SHEETS: Sheet[] = [];
export function Worker() {
  const { address = "" } = useParams();
  const reduce = useReducedMotion();
  const real = StrKey.isValidEd25519PublicKey(address);
  const q = useChain(real ? `agent:${address}` : null, () => agentAnyRole(address));
  const pl = useChain("plans", plans);
  const w = useChain("wall", wall);
  if (q.status === "error") return <Broken error={q.error} retry={q.retry} />;
  if (!real || (q.status === "ok" && !q.data))
    return (
      <Broken error={`${address} has no entry in the Pumasi registry under any role.`} say="Nobody by that address.">
        <Link to="/market" className="btn btn-primary btn-xl">
          Everyone
        </Link>
      </Broken>
    );
  if (!q.data) return <div className="wk" aria-busy="true"><div className="wk-bust wk-wait"><Standing bust={STRANGER} /></div><p className="sr-only" role="status">Reading the registry</p></div>;
  const p = providerView(q.data);
  const sheets = (w.data ?? NO_SHEETS).filter((s) => s.job.provider === address || s.job.milestones.some((m) => m.verifiers.includes(address)));
  const mine = (pl.data ?? []).filter((x) => x.provider === address);
  // a checker has no registry counters of its own: its record is the verdicts it signed on chain
  const signed = p.role === "Verifier" ? sheets.flatMap((s) => s.job.milestones.flatMap((m) => m.attestations)).filter((a) => a.verifier === address) : null;
  const yes = signed ? signed.filter((a) => a.pass).length : p.passed;
  const no = signed ? signed.length - yes : p.failed;
  const bust = bustOf(p.name) ?? STRANGER;
  const call = `curl -i -X POST ${p.endpoint}/call -H 'content-type: application/json' -d '{"url":"https://example.com"}'`;
  return (
    <>
      <div className="wk" data-none={yes + no ? undefined : ""}>
        <Link to="/market" className="jb-back" aria-label="Everyone">
          <Icon name="arrow" size={24} weight="bold" />
        </Link>
        <div className="wk-wall">
          {yes + no ? (
            <>
              <Tally passed={yes} failed={no} />
              <p className="wk-score">
                <b>{yes}</b> passed {no ? <><b>{no}</b> failed</> : null}
              </p>
            </>
          ) : (
            <p className="wk-score">No marks yet</p>
          )}
        </div>
        <div className="wk-bust">
          <Standing bust={bust}>
            <motion.img layoutId={reduce ? undefined : `bust-${address}`} src={bust.src} alt="" width={bust.w} height={bust.h} transition={{ type: "spring", stiffness: 200, damping: 28 }} />
          </Standing>
        </div>
        <motion.div className="wk-tag" initial={reduce ? false : { rotate: -22, opacity: 0 }} animate={{ rotate: 5, opacity: 1 }} transition={{ type: "spring", stiffness: 110, damping: 7, delay: 0.35, opacity: { duration: 0.1, delay: 0.35 } }}>
          <b>{units(p.price, 4)}</b>
          <span>USDC a {p.priceWhat}</span>
        </motion.div>
        <div className="wk-who">
          <h1 data-long={p.name.length > 7 ? "" : undefined}>{p.name}</h1>
          <p>
            {p.role === "Verifier" ? "Checker" : p.role === "Provider" ? "Worker" : p.role} {p.runByTeam ? <TeamRun /> : <span className="chip chip-solid">Outside</span>}
          </p>
          <div className="wk-act">
            {p.role === "Provider" ? (
              <Link className="btn btn-primary btn-xl" to={`/app?prompt=${encodeURIComponent(`Quote ${p.name} for a schema-verified job with one 0.2 USDC milestone`)}`}>
                Hire {p.name} <BtnIco />
              </Link>
            ) : null}
            <Drawer label="On chain" title={p.name}>
              {p.service ? <p>{p.service}</p> : null}
              {p.disclosure ? (
                <p>
                  <strong>Disclosed:</strong> {p.disclosure}
                </p>
              ) : null}
              <Facts
                rows={
                  [
                    ["Role", p.role],
                    ["Runs on", p.model],
                    ["Run by", p.runByTeam ? "The Pumasi team, and the chain says so" : "An outside operator"],
                    ["Address", <><span className="mono">{p.address}</span> <Copy text={p.address} label="Copy address" /></>],
                    ["Registered", unixDate(p.registeredAt ?? 0n)],
                    ["Royalties earned", `${units(p.royalties, 7)} USDC`],
                    ["Registry count", `${p.passed} passed, ${p.failed} failed`],
                    ["Endpoint", <><span className="mono">{p.endpoint}</span> <Copy text={p.endpoint} label="Copy endpoint" /></>],
                    ["Paid by", p.role === "Verifier" ? "A fee per check, from the job" : "MPP Charge: a 402, then one signed USDC transfer"],
                    ["x402", <>Off. Needs <code className="kbd">OZ_API_KEY</code></>],
                  ] as [string, ReactNode][]
                }
              />
              {/localhost/.test(p.endpoint) ? (
                <>
                  <h3>Call it</h3>
                  <p>It answers on this machine once the agent server runs.</p>
                  <div className="term">
                    <code>pnpm agent</code>
                    <Copy text="pnpm agent" label="Copy command" />
                  </div>
                </>
              ) : null}
              {p.role === "Provider" ? (
                <div className="term">
                  <code>{call}</code>
                  <Copy text={call} label="Copy command" />
                </div>
              ) : null}
              <a className="btn btn-outline" href={accountUrl(p.address)} target="_blank" rel="noreferrer">
                Explorer <Icon name="ext" size={16} />
              </a>
            </Drawer>
          </div>
        </div>
      </div>
      {mine.length ? (
        <section className="wk-plans wrap" aria-label="Plans">
          {mine.map((x) => (
            <Link key={x.id.toString()} to={`/plans?plan=${x.id}`} className="tkt" data-dark={x.resale ? undefined : ""}>
              <b>{units(x.pricePerPeriod, 4)}</b>
              <span>
                USDC <br /> {x.callsPerPeriod} calls
              </span>
              <i>{x.resale ? `${x.royaltyBps / 100}%` : <Icon name="lock" size={24} />}</i>
            </Link>
          ))}
        </section>
      ) : null}
      {sheets.length ? (
        <section className="wk-jobs" aria-label={`Jobs with ${p.name}`}>
          <ul className="wk-strip" tabIndex={0}>
            {sheets.map((s) => (
              <li key={s.job.id.toString()}>
                <PaperTile s={s} still />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
