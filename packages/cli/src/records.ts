/** The trading record of anybody's agent, from the chain, with the answer to "good or lucky?". Costs nothing. */
import { LUCK, RECORD, agentsOf, fromUnits, luckOf, nextCall, readAgent, recallCalls, savedRecord, type AgentRecord, type Jari } from "@jari/sdk";
import { agents, pick, type OnlineAgent } from "./online.js";

const at = (secs: number) => new Date(secs * 1000).toISOString();
const percent = (n: number) => Number(n.toFixed(2));
/** Against the agent, like on the page: −0.564% is −0.57%. The small number is for 0.1 + 0.2. */
export const against = (n: number) => Math.floor(n * 100 + 1e-9) / 100;
export const sums = (r: AgentRecord) => ({ result_percent: against(r.resultPct), calls: r.finished, won: r.won, lost: r.lost, missed: r.missed });

/** Every trading agent whose owner's server answers. */
export async function records(c: Jari) {
  return Promise.all(
    (await agents(c, true)).map(async (a) => {
      const r = a.card.trades!.record && (await readAgent(c.chain, a.card.trades!.record));
      return { agent: a.id, name: a.card.name, job: a.card.job, run_by: a.ownerName, online: a.card.state === "online", ...(r ? sums(r) : { calls: 0 }), ...price(a) };
    }),
  );
}
const price = (a: OnlineAgent) => (a.card.trades?.one ? { usdc_per_call: fromUnits(BigInt(a.card.trades.one)) } : {});

/** One of them. `<owner>/<name>` works too, and needs nobody's server. */
export async function record(c: Jari, id: string) {
  const [, owner, name] = /^(G[A-Z2-7]{55})\/(.+)$/.exec(id) ?? [];
  let a: OnlineAgent | null = null;
  let r: AgentRecord | null | undefined;
  if (owner) r = c.record && (await agentsOf(c.chain, c.record.id, owner)).find((x) => x.name.toLowerCase() === name.toLowerCase());
  else {
    a = pick(await agents(c, true), id);
    r = a.card.trades!.record && (await readAgent(c.chain, a.card.trades!.record));
  }
  if (!r) throw new Error(`${a?.card.name ?? name} has no record on Stellar yet.`);
  const saved = a ? await savedRecord(a.url, a.card.id).catch(() => null) : null;
  const { calls, proven } = await recallCalls(c.chain, r, saved?.events ?? []);
  const luck = proven ? luckOf(r, calls) : null;
  const now = Math.floor(Date.now() / 1000);
  return {
    agent: a?.id ?? id,
    ...(a ? { name: a.card.name, job: a.card.job, run_by: a.ownerName, model: a.card.model.name, ...price(a) } : {}),
    record: { contract: r.contract, owner: r.owner, n: r.n },
    since: r.firstAt && at(r.firstAt),
    ...sums(r),
    worst_fall_percent: percent(r.worstFallPct),
    every_call_accounted_for: proven,
    good_or_lucky: !luck
      ? { answer: "The list of calls doesn't add up to the hash on Stellar yet, so this can't be said. Try again in a minute." }
      : luck.asGood === null
        ? { answer: `Too early to tell. It speaks from ${LUCK.enough} calls that don't overlap; so far there are ${luck.tosses}.` }
        : { coin_flippers: LUCK.flippers, did_as_well_or_better: luck.asGood, answer: `${luck.asGood} of ${LUCK.flippers} coin flippers with the same calls did as well or better.${luck.asGood > LUCK.rare ? " So luck alone can explain this record." : ""} It says nothing about the next call.` },
    sealed_now: r.open.filter((o) => o.endsAt > now).map((o) => ({ call: o.index, starts: at(o.startsAt), ends: at(o.endsAt), seal: o.seal })),
    ...(a ? { next_call_due: at(nextCall(a.card.trades!, now)) } : {}),
    last_calls: calls
      .filter((x) => x.state !== "sealed")
      .slice(0, 10)
      .map((x) => ({ call: x.index, ...(x.coin ? { coin: x.coin, direction: x.up ? "up" : "down" } : {}), state: x.state === "opened" ? (x.result! > 0n ? "won" : "lost") : x.state, result_usd: Number(x.result ?? 0n) / 1e7 })),
    started_with_usd: Number(RECORD.account) / 1e7,
  };
}
