/** Royalty ledger row + split chip, and the proof table row (CoW tx table + hairline cells + year rows). */
import { units } from "../data/format";
import { nameOf, type ProofRow as ProofRec, type RoyaltyRec } from "../data/recorded";
import { Avatar, Icon, TxLink } from "./primitives";
import { txUrl } from "../data/recorded";

const toUnits = (s: string) => BigInt(s);

export function RoyaltyRow({ r, provider, reseller, payer, royaltyBps }: { r: RoyaltyRec; provider: string; reseller: string; payer: string; royaltyBps: number }) {
  return (
    <li className="roy-row">
      <span className="mono roy-time muted">{r.at ? r.at.slice(11, 19) : `L${r.ledger}`}</span>
      <span className="roy-who">
        <Avatar name={nameOf(reseller) ?? "R"} size={26} />
        <Icon name="arrow" size={14} />
        <Avatar name={nameOf(payer)?.replace(/e2e /, "") ?? "B"} size={26} tone="muted" />
        <span className="small">
          {nameOf(reseller)} settles ch #{r.channel} · {r.callsDelta} call{r.callsDelta === 1 ? "" : "s"}
          <span className="muted"> ({r.calls} total)</span>
        </span>
      </span>
      <span className="mono roy-amt">{units(toUnits(r.delta), 4)} USDC</span>
      <span className="roy-split">
        <span className="split-mini kaki-wash">
          {nameOf(provider)} {royaltyBps / 100}% · {units(toUnits(r.royalty), 4)}
        </span>
        <span className="split-mini cobalt-wash">
          {nameOf(reseller)} {100 - royaltyBps / 100}% · {units(toUnits(r.toRelay), 4)}
        </span>
      </span>
      <span className="roy-why small muted">{r.why}</span>
      <TxLink hash={r.hash} />
    </li>
  );
}

const AREA_CHIP: Record<string, string> = { Escrow: "escrow", Swap: "intents", Plans: "market", Budget: "budget", "Paid calls": "USDC SAC", Setup: "setup" };

export function ProofRow({ r }: { r: ProofRec }) {
  const refused = r.expect !== "success";
  return (
    <li className={`proof-row ${refused ? "refused" : ""}`}>
      <span className="mono proof-ledger">{r.ledger ? r.ledger.toLocaleString("en-US") : "n/a"}</span>
      <span className="proof-action">
        <span className="proof-label">{r.label}</span>
        {r.by ? <span className="proof-sub">Sent by {r.by}</span> : null}
        {refused && r.reason ? <span className="small fail proof-reason">{r.reason}</span> : null}
      </span>
      <span className="proof-contract">
        <span className="cap" title={r.contract ?? ""}>
          {r.contract ? (nameOf(r.contract)?.replace(" contract", "") ?? AREA_CHIP[r.area]) : AREA_CHIP[r.area]}
        </span>
      </span>
      <span className="mono proof-amt">{r.amount ? `${r.amount.value} ${r.amount.unit}` : ""}</span>
      <span className="proof-status">
        {refused ? (
          <span className="status status-fail">Refused</span>
        ) : (
          <span className="proof-ok">
            <Icon name="check" size={16} /> Success
          </span>
        )}
      </span>
      <a className="arrow-btn" href={txUrl(r.hash)} target="_blank" rel="noreferrer" aria-label={`Open ${r.hash.slice(0, 10)} on stellar.expert`}>
        <Icon name="ext" />
      </a>
    </li>
  );
}

export { TxLink };
