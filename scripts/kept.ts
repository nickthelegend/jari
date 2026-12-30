/** Everything Jari has on Stellar's ledger, how long the network keeps it, and when somebody has to pay for more. */
import { xdr, type rpc } from "@stellar/stellar-sdk";
import { OWNER, readJson } from "./lib.ts";
import { runFiles } from "./runs.ts";
import { contractKeys, entryKey, keptUntil, native, sv, type Chain, type connect } from "../packages/sdk/src/index.ts";

export const DAY = 86_400_000;
/** BUMP_AT in packages/contracts/common: these renew themselves, on the caller's bill, once less than this many days are left. */
const RENEWS_AT = 7;
const RENEW = ["market", "registry", "budget", "escrow", "referee", "intents"];

export interface Kept {
  name: string;
  /** Its instance and its code. */
  keys: xdr.LedgerKey[];
  /** Days before the end that the first caller pays. 0: it never renews itself. */
  early: number;
}
/** What Jari runs on. The other three belong to the earlier work. */
export const kept = (deployment: any, names = ["market", "registry", "budget", "record", "split", "bond", "gain", "court"]): Kept[] =>
  names.filter((n) => !["bond", "gain", "court"].includes(n) || deployment.contracts[n]).map((name) => {
    const c = name === "budget" ? deployment.contracts.budgets.ava : deployment.contracts[name];
    return { name, keys: contractKeys(c.contract, c.wasmHash), early: RENEW.includes(name) ? RENEWS_AT : 0 };
  });
/** When the first of its two entries runs out, and when that costs somebody something. Milliseconds. */
export async function dueOf(chain: Chain, c: Kept): Promise<{ ends: number; due: number }> {
  const ends = Math.min(...(await keptUntil(chain, c.keys)).map((k) => k.at.getTime()));
  return { ends, due: ends - c.early * DAY };
}

/** The longest the network keeps anything, in ledgers from now. A few less than its setting, because ledgers pass. */
export async function longest(chain: Chain): Promise<number> {
  const id = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }));
  const [e] = (await chain.server.getLedgerEntries(id)).entries;
  if (e?.val.type !== "configSetting") throw new Error("testnet didn't give its storage settings");
  return Number((e.val.configSetting.value as xdr.StateArchivalSettings).maxEntryTtl) - 10;
}

type Entry = rpc.Api.LedgerEntryResult;
export interface Group {
  name: string;
  entries: { key: xdr.LedgerKey; until: number }[];
}
/**
 * Every entry of ours, by asking for each one that can exist: the contracts count what they made. Also what they depend on
 * and don't own: their balances of test USDC and XLM, those two tokens, and Reflector's feed.
 */
export async function everything(p: ReturnType<typeof connect>): Promise<{ groups: Group[]; now: number }> {
  const { chain } = p;
  const d = p.deployment as any;
  const c = d.contracts;
  let now = 0;
  const ask = async (keys: xdr.LedgerKey[]) => {
    const got: Entry[] = [];
    for (let i = 0; i < keys.length; i += 200) {
      const r = await chain.server.getLedgerEntries(...keys.slice(i, i + 200));
      now = r.latestLedger;
      got.push(...r.entries);
    }
    return got;
  };
  const instance = (id: string) => entryKey(id, xdr.ScVal.scvLedgerKeyContractInstance());
  /** The numbers a contract keeps in its instance, by name, and the hash of its code. */
  const inside = async (id: string) => {
    const [e] = await ask([instance(id)]);
    if (e?.val.type !== "contractData" || e.val.contractData.val.type !== "scvContractInstance") throw new Error(`${id} isn't on the ledger`);
    const i = e.val.contractData.val.instance;
    const names = new Map((i.storage ?? []).map((x: xdr.ScMapEntry) => [String([native(x.key)].flat()[0]), native(x.val)]));
    return { count: (name: string) => Number(names.get(name) ?? 0), code: i.executable.type === "contractExecutableWasm" ? Buffer.from(i.executable.wasmHash.toXDR()).toString("hex") : null };
  };
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
  const k = (id: string, name: string, ...args: xdr.ScVal[]) => entryKey(id, sv.vec([sv.symbol(name), ...args]));
  const ours = [c.market, c.registry, c.budgets.ava, c.record, c.split, c.bond, c.gain, c.court, c.escrow, c.referee, c.intents].filter(Boolean).map((x) => x.contract as string);
  const people = [...new Set([OWNER, ...(Object.values(d.accounts) as string[])])];

  const [market, split, escrow, intents] = await Promise.all([c.market, c.split, c.escrow, c.intents].map((x) => inside(x.contract)));
  const plans = upTo(market.count("NextPlan"));
  const all = new Map<string, xdr.LedgerKey[]>();
  all.set("the contracts", kept(d, ["market", "registry", "budget", "record", "split", "bond", "gain", "court", "escrow", "referee", "intents"]).flatMap((x) => x.keys));
  all.set("plans, subscriptions and limits", [
    ...plans.map((i) => k(c.market.contract, "Plan", sv.u64(i))),
    ...upTo(market.count("NextSub")).map((i) => k(c.market.contract, "Sub", sv.u64(i))),
    ...upTo(market.count("NextChannel")).map((i) => k(c.market.contract, "Channel", sv.u64(i))),
    ...people.flatMap((a) => plans.map((i) => k(c.market.contract, "Alloc", sv.address(a), sv.u64(i)))),
  ]);
  all.set("trading records", upTo(20).map((n) => p.record!.agentKey(OWNER, n)));
  if (p.bond) all.set("stakes, and what is set aside for a rental", [...upTo(20).map((n) => p.bond!.agentKey(OWNER, n)), ...upTo(market.count("NextSub")).map((i) => entryKey(p.bond!.id, sv.u64(i)))]);
  if (p.gain) {
    const offered = (await p.gain.agents(upTo(20).map((n) => ({ owner: OWNER, n })))).flatMap((a, n) => (a ? [{ a, n }] : []));
    // the contract keeps no list of its rentals; its events of the last week name them
    const rented = (await Promise.all(offered.map(({ n }) => p.gain!.rentalsOf({ owner: OWNER, n })))).flatMap((r) => r.ids);
    if (offered.length)
      all.set("\"No gain, no rent\"", [
        ...offered.flatMap(({ a, n }) => [p.gain!.agentKey(OWNER, n), ...upTo(a.made).map((i) => k(p.gain!.id, "Call", sv.address(OWNER), sv.u32(n), sv.u32(i)))]),
        ...rented.flatMap((r) => [k(p.gain!.id, "Rental", sv.address(r.who), sv.u32(r.k)), k(p.gain!.id, "Rentals", sv.address(r.who))]),
      ]);
  }
  if (p.court) {
    // no list of its jobs either. Those of the last week are in its events, and the recorded ones have to stay for pnpm verify
    const [{ orders }, voters] = await Promise.all([p.court.ordersFor(null), p.court.voters()]);
    const recorded = runFiles().map((f) => readJson(f)).filter((d) => d.kind === "jari-court");
    const ids = [...new Set([...orders.map((o) => o.id), ...recorded.flatMap((d) => d.cases.map((x: any) => x.job.id as string))])];
    const stakes = [...voters, ...(await p.court.jobs(ids)).flatMap((j) => (j ? [{ owner: j.owner, agent: j.agent }, ...j.ballots] : []))];
    if (ids.length) all.set("jobs with a stake, their agents and voters", [p.court.votersKey(), ...ids.map((x) => p.court!.jobKey(x)), ...[...new Map(stakes.map((s) => [`${s.owner}/${s.agent}`, s])).values()].map((s) => p.court!.stakeKey(s.owner, s.agent))]);
  }
  all.set("splits, and who allows them", [...upTo(split.count("next")).map((i) => entryKey(c.split.contract, sv.u64(i))), ...plans.map((i) => k(c.split.contract, "allow", sv.u64(i)))]);
  const roles = upTo(8);
  const lists = await ask(roles.map((r) => k(c.registry.contract, "List", sv.u32(r))));
  const listed = [...new Set([...people, ...lists.flatMap((e) => (e.val.type === "contractData" ? (native(e.val.contractData.val) as string[]) : []))])];
  all.set("the registry's lists", [
    ...roles.map((r) => k(c.registry.contract, "List", sv.u32(r))),
    ...listed.flatMap((a) => [k(c.registry.contract, "Rep", sv.address(a)), ...roles.map((r) => k(c.registry.contract, "Agent", sv.address(a), sv.u32(r)))]),
    ...ours.map((id) => k(c.registry.contract, "Reporter", sv.address(id))),
  ]);
  const jobs = upTo(escrow.count("NextJob"));
  all.set("the earlier work's jobs and swaps", [
    ...jobs.map((i) => k(c.escrow.contract, "Job", sv.u64(i))),
    ...upTo(escrow.count("NextTask")).map((i) => k(c.escrow.contract, "Task", sv.u64(i))),
    ...upTo(escrow.count("NextPurchase")).map((i) => k(c.escrow.contract, "Purchase", sv.u64(i))),
    ...jobs.flatMap((i) => ["Task", "Answer", "Verdict"].flatMap((n) => upTo(4).map((x) => k(c.referee.contract, n, sv.u64(i), sv.u32(x))))),
    ...upTo(intents.count("Next")).flatMap((i) => ["Intent", "Bids"].map((n) => k(c.intents.contract, n, sv.u64(i)))),
    ...upTo(intents.count("NextYield")).map((i) => k(c.intents.contract, "Yield", sv.u64(i))),
  ]);
  const feed = await inside(c.record.feed);
  all.set("test USDC, XLM and Reflector's feed", [
    ...[d.tokens.usdc, d.tokens.xlm].flatMap((t: string) => [instance(t), ...ours.map((id) => k(t, "Balance", sv.address(id)))]),
    instance(c.record.feed),
    ...(feed.code ? [contractKeys(c.record.feed, feed.code)[1]] : []),
  ]);
  const groups: Group[] = [];
  for (const [name, keys] of all) groups.push({ name, entries: (await ask(keys)).map((e) => ({ key: e.key, until: e.liveUntilLedgerSeq! })) });
  return { groups, now };
}
export const dateOf = (ledger: number, now: number) => new Date(Date.now() + (ledger - now) * 5000);
