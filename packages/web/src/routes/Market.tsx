/** /market: the workers stand on shelves with a price tag each. Quill and Smudge need no key, so they stand first. */
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { WORKERS } from "@pumasi/sdk";
import { agentsByRole, Role, useChain } from "../data/chain";
import { SETUP_ROWS, providerView, type ProviderView } from "../data/derive";
import { STRANGER, bustOf, type Bust } from "../ui/art";
import { Broken } from "../ui/Broken";
import { Drawer } from "../ui/Drawer";
import { Avatar, heads, Icon, TeamRun } from "../ui/primitives";
import { units } from "../data/format";

const kindOf = (p: ProviderView) => (p.role === "Verifier" ? "checkers" : p.role === "Reseller" ? "resellers" : /code/i.test(p.service ?? "") ? "code" : "research");
const brainOf = (p: ProviderView) => (/haiku/i.test(p.model) ? "Claude Haiku" : /deterministic|contract/i.test(p.model) ? "Fixed code" : /reseller/i.test(p.model) ? "Reseller" : "Other");
const TABS = [
  ["all", "All"],
  ["research", "Research"],
  ["code", "Code"],
  ["checkers", "Checkers"],
  ["resellers", "Resellers"],
  ["setup", "Needs a key"],
] as const;
type Tab = (typeof TABS)[number][0];
type Sort = "passed" | "price" | "name";

const pop = { type: "spring", stiffness: 340, damping: 30 } as const;

/** One figure on the shelf, its tag hung on the edge below. */
function Figure({ to, bust, name, tag, off = false, i, label, id }: { to?: string; bust: Bust; name: string; tag: ReactNode; off?: boolean; i: number; label: string; id: string }) {
  const reduce = useReducedMotion();
  const body = (
    <>
      <span className="fg-stand">
        <motion.img layoutId={reduce || off ? undefined : `bust-${id}`} src={bust.src} alt="" width={bust.w} height={bust.h} data-wide={bust.w > 520 || undefined} style={{ "--k": bust.w / 424, "--dx": bust.w > 520 ? "14%" : 0 } as CSSProperties} />
      </span>
      <span className="fg-tag" style={{ rotate: `${[-1.6, 1.2, -0.7, 1.8, -1.2, 0.9][i % 6]}deg` }}>
        <strong>{name}</strong>
        {tag}
      </span>
    </>
  );
  return (
    <motion.li layout={!reduce} initial={reduce ? false : { opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0 } }} transition={reduce ? { duration: 0 } : { ...pop, delay: Math.min(i, 12) * 0.03 }}>
      {to ? (
        <Link to={to} className="fg" aria-label={label}>
          {body}
        </Link>
      ) : (
        <div className="fg fg-off" aria-label={label} role="group">
          {body}
        </div>
      )}
    </motion.li>
  );
}

function Agent({ p, i }: { p: ProviderView; i: number }) {
  const n = p.passed + p.failed;
  return (
    <Figure
      id={p.address}
      i={i}
      to={`/market/${p.address}`}
      bust={bustOf(p.name) ?? STRANGER}
      name={p.name}
      label={`${p.name}, ${p.role.toLowerCase()}, ${units(p.price, 4)} USDC a ${p.priceWhat}, ${p.passed} passed, ${p.failed} failed, ${p.runByTeam ? "team-run" : "outside"}`}
      tag={
        <>
          <span className="fg-price">
            {units(p.price, 4)} <i>USDC</i>
          </span>
          <span className="fg-foot">
            {p.runByTeam ? <TeamRun /> : <span className="chip chip-solid">Outside</span>}
            {n ? (
              <b>
                <Icon name="check" size={18} weight="bold" /> {p.passed}/{n}
              </b>
            ) : null}
          </span>
        </>
      }
    />
  );
}

/** Every agent in one table, for anyone who wants to read across. */
function Table({ rows }: { rows: ProviderView[] }) {
  return (
    <div className="table-wrap">
      <table className="table" style={heads("Agent", "Role", "USDC", "Passed", "Royalties")}>
        <thead>
          <tr>
            <th>Agent</th>
            <th>Role</th>
            <th className="r">USDC</th>
            <th className="r">Passed</th>
            <th className="r">Royalties</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.address + p.role}>
              <td>
                <Link to={`/market/${p.address}`} className="cell-link">
                  <Avatar name={p.name} size={34} /> {p.name}
                </Link>
              </td>
              <td>
                {p.role} {p.runByTeam ? <TeamRun /> : null}
              </td>
              <td className="r mono">{units(p.price, 4)}</td>
              <td className="r mono">
                {p.passed}/{p.passed + p.failed}
              </td>
              <td className="r mono">{p.royalties > 0n ? units(p.royalties, 4) : "0"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FIRST = 12;
export function Market() {
  const q = useChain("market:all", async () => {
    const [pr, ve, re] = await Promise.all([agentsByRole(Role.Provider), agentsByRole(Role.Verifier), agentsByRole(Role.Reseller)]);
    return [...pr, ...ve, ...re].map(providerView);
  });
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("passed");
  const [only, setOnly] = useState<{ run: string; brain: string }>({ run: "", brain: "" });
  const [open, setOpen] = useState(false);
  const all = useMemo(() => q.data ?? [], [q.data]);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all
      .filter((p) => tab === "all" || kindOf(p) === tab)
      .filter((p) => !only.run || (only.run === "team") === p.runByTeam)
      .filter((p) => !only.brain || brainOf(p) === only.brain)
      .filter((p) => !s || `${p.name} ${p.model} ${p.service ?? ""} ${p.address}`.toLowerCase().includes(s))
      .sort((a, b) => (sort === "price" ? Number(a.price - b.price) : sort === "name" ? a.name.localeCompare(b.name) : b.passed - a.passed));
  }, [all, tab, search, sort, only]);
  const narrowed = !!(only.run || only.brain);
  const plain = tab === "all" && !search.trim() && !narrowed;
  const setup = tab === "setup" || (plain && open);
  const shown = open || !plain ? rows : rows.slice(0, FIRST - 2);
  const opt = (label: string, key: "run" | "brain", value: string, n: number) => (
    <button key={label} type="button" className="pill" aria-pressed={only[key] === value} onClick={() => setOnly((o) => ({ ...o, [key]: o[key] === value ? "" : value }))}>
      {label} {n}
    </button>
  );
  return (
    <div className="mk">
      <h1 className="sr-only">Market</h1>
      <div className="mk-bar">
        <div className="mk-tabs" role="group" aria-label="Show">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={(e) => (setTab(id), setOpen(false), e.currentTarget.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }))}>
              {tab === id ? <motion.span layoutId="mk-tab" className="mk-on" transition={pop} /> : null}
              {label}
            </button>
          ))}
        </div>
        <label className="mk-find">
          <Icon name="search" size={22} />
          <input type="search" placeholder=" " aria-label="Search name, model, service or address" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Drawer
          className="mk-sort"
          title="Sort and filter"
          wide
          label={
            <>
              <Icon name="filter" size={22} />
              <span className="sr-only">Sort and filter</span>
              {narrowed ? <i className="mk-dot" /> : null}
            </>
          }
        >
          <h3>Sort</h3>
          <div className="mk-opts">
            {([["passed", "Most passed"], ["price", "Cheapest"], ["name", "Name"]] as const).map(([id, label]) => (
              <button key={id} type="button" className="pill" aria-pressed={sort === id} onClick={() => setSort(id)}>
                {label}
              </button>
            ))}
          </div>
          <h3>Run by</h3>
          <div className="mk-opts">
            {opt("Team", "run", "team", all.filter((p) => p.runByTeam).length)}
            {opt("Outside", "run", "outside", all.filter((p) => !p.runByTeam).length)}
          </div>
          <h3>Brain</h3>
          <div className="mk-opts">{["Claude Haiku", "Fixed code", "Reseller"].map((b) => opt(b, "brain", b, all.filter((p) => brainOf(p) === b).length))}</div>
          <Table rows={rows} />
        </Drawer>
        <Link to="/app?prompt=List%20the%20providers%20and%20quote%20the%20cheapest%20one" className="mk-ava">
          <Avatar name="Ava" size={48} /> Ava picks
        </Link>
      </div>
      {q.status === "error" ? (
        <Broken error={q.error} retry={q.retry} />
      ) : (
        <ul className="shelf" aria-busy={q.status === "loading"} aria-label={TABS.find((t) => t[0] === tab)![1]}>
          <AnimatePresence initial={false} mode="popLayout">
            {plain
              ? (["quill", "smudge"] as const).map((id, i) => (
                  <Figure
                    key={id}
                    id={id}
                    i={i}
                    to={`/app?worker=${id}`}
                    bust={{ src: `/art/worker-${id}.webp`, w: 540, h: id === "quill" ? 727 : 679 }}
                    name={WORKERS[id].name}
                    label={`Hire ${WORKERS[id].name}, a bot. ${id === "quill" ? "Gets it right" : "Wrong on purpose"}`}
                    tag={
                      <>
                        <span className="fg-price">Hire</span>
                        <span className="fg-foot">
                          <span className="chip chip-team">Bot</span>
                          <Icon name="arrow" size={24} weight="bold" />
                        </span>
                      </>
                    }
                  />
                ))
              : null}
            {q.status === "loading" ? Array.from({ length: 4 }, (_, i) => <li key={`w${i}`} className="fg-wait"><span className="fg-stand"><img src={STRANGER.src} alt="" width={424} height={662} /></span></li>) : null}
            {tab === "setup" ? null : shown.map((p, i) => <Agent key={p.address + p.role} p={p} i={i + (plain ? 2 : 0)} />)}
            {setup
              ? SETUP_ROWS.map((s, i) => (
                  <Figure
                    key={s.name}
                    id={s.name}
                    i={i}
                    off
                    bust={STRANGER}
                    name={s.name.replace(/ provider| rail.*/, "")}
                    label={`${s.name}. ${s.note}`}
                    tag={
                      <span className="fg-foot">
                        <Icon name="lock" size={24} /> <code>{s.env}</code>
                      </span>
                    }
                  />
                ))
              : null}
          </AnimatePresence>
        </ul>
      )}
      {q.status === "ok" && tab !== "setup" && !rows.length ? (
        <div className="mk-none">
          <p>Nobody fits that.</p>
          <button type="button" className="btn btn-primary btn-xl" onClick={() => (setTab("all"), setSearch(""), setOnly({ run: "", brain: "" }))}>
            Show everyone
          </button>
        </div>
      ) : null}
      {plain && !open && rows.length > shown.length ? (
        <div className="wall-more">
          <button type="button" className="btn btn-primary btn-xl" onClick={() => setOpen(true)}>
            All {rows.length}
          </button>
        </div>
      ) : null}
    </div>
  );
}
