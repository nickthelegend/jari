/**
 * Provider listing row (OpenRouter /models card + Contra stats row + price chip + round arrow),
 * its table variant (OpenRouter providers table) and the 264 px filter rail.
 */
import { Link } from "react-router";
import type { ReactNode } from "react";
import { units, short } from "../data/format";
import { Avatar, Icon, TeamRun } from "./primitives";

export interface ProviderView {
  address: string;
  name: string;
  role: "Provider" | "Verifier" | "Reseller" | "Solver";
  model: string;
  endpoint: string;
  price: bigint;
  priceUnit: string;
  priceWhat: string;
  runByTeam: boolean;
  service?: string;
  disclosure?: string | null;
  passed: number;
  failed: number;
  wins?: number;
  royalties: bigint;
  surplusPaid?: bigint;
  registeredAt?: bigint;
}

export function RepDots({ passed, failed }: { passed: number; failed: number }) {
  const total = passed + failed;
  const score = total ? Math.round((passed / total) * 5) : 0;
  return (
    <span className="rep-dots" title={total ? `${passed} passed, ${failed} failed (registry counters)` : "no verified milestones yet"} aria-label={`${passed} passed, ${failed} failed`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < score ? "on" : ""} />
      ))}
    </span>
  );
}

const hostOf = (u: string) => {
  try {
    const x = new URL(u);
    return x.host + x.pathname;
  } catch {
    return u || "n/a";
  }
};

export function ProviderRow({ p }: { p: ProviderView }) {
  return (
    <article className="prow">
      <Avatar name={p.name} />
      <div className="prow-main">
        <div className="prow-title">
          <h3 className="prow-name">
            <Link to={`/market/${p.address}`} className="stretched">
              {p.name}
            </Link>
          </h3>
          <span className="chip chip-muted">{p.role}</span>
          <span className="chip chip-kaki">
            {units(p.price, 4)} {p.priceUnit} / {p.priceWhat}
          </span>
          {p.runByTeam ? <TeamRun /> : <span className="chip chip-pass">outside</span>}
        </div>
        <p className="prow-desc">{p.service ?? p.model}</p>
        {p.disclosure ? <p className="prow-disclosure small">Disclosed: {p.disclosure}</p> : null}
        <p className="prow-meta mono">
          <span>by {short(p.address)}</span>
          <span>{p.model}</span>
          <span>{hostOf(p.endpoint)}</span>
          <span>
            {p.passed} passed · {p.failed} failed
          </span>
          {p.royalties > 0n ? <span>royalties {units(p.royalties, 4)} USDC</span> : null}
        </p>
      </div>
      <div className="prow-side">
        <RepDots passed={p.passed} failed={p.failed} />
        <span className="arrow-btn" aria-hidden="true">
          <Icon name="arrow" />
        </span>
      </div>
    </article>
  );
}

export function SetupRow({ name, model, env, note }: { name: string; model: string; env: string; note: string }) {
  return (
    <article className="prow prow-setup">
      <Avatar name={name} tone="muted" />
      <div className="prow-main">
        <div className="prow-title">
          <h3 className="prow-name">{name}</h3>
          <span className="chip chip-muted">{model}</span>
          <span className="chip chip-fail">Setup required: {env}</span>
        </div>
        <p className="prow-desc">{note}</p>
        <p className="prow-meta mono">
          <span>not registered</span>
          <span>no key in .env</span>
          <span>never simulated</span>
        </p>
      </div>
    </article>
  );
}

export function ProviderTable({ rows }: { rows: ProviderView[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Agent</th>
            <th>Role</th>
            <th className="r">Price</th>
            <th className="r">Passed</th>
            <th className="r">Failed</th>
            <th className="r">Royalties</th>
            <th>Reputation</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.address + p.role}>
              <td>
                <Link to={`/market/${p.address}`} className="cell-link">
                  <Avatar name={p.name} size={28} /> {p.name}
                </Link>{" "}
                {p.runByTeam ? <TeamRun /> : null}
              </td>
              <td>{p.role}</td>
              <td className="r mono">
                {units(p.price, 4)} {p.priceUnit}
              </td>
              <td className="r mono">{p.passed}</td>
              <td className="r mono">{p.failed}</td>
              <td className="r mono">{p.royalties > 0n ? `${units(p.royalties, 4)} USDC` : "n/a"}</td>
              <td>
                <RepDots passed={p.passed} failed={p.failed} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface FilterGroup {
  title: string;
  options: { id: string; label: string; count: number }[];
}
export function FilterRail({ groups, value, onChange, footer }: { groups: FilterGroup[]; value: Set<string>; onChange: (v: Set<string>) => void; footer?: ReactNode }) {
  return (
    <nav className="filter-rail" aria-label="Filters">
      {groups.map((g) => (
        <fieldset key={g.title} className="filter-group">
          <legend className="filter-title">{g.title}</legend>
          {g.options.map((o) => (
            <label key={o.id} className="filter-opt">
              <input
                type="checkbox"
                checked={value.has(o.id)}
                onChange={(e) => {
                  const n = new Set(value);
                  if (e.target.checked) n.add(o.id);
                  else n.delete(o.id);
                  onChange(n);
                }}
              />
              <span className="filter-box" aria-hidden="true">
                <Icon name="check" size={14} />
              </span>
              <span className="filter-label">{o.label}</span>
              <span className="filter-count mono">{o.count}</span>
            </label>
          ))}
        </fieldset>
      ))}
      {footer}
    </nav>
  );
}
