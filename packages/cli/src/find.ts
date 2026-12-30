/** `find_agents`: who fits a need, with what somebody has to know before they hire: the price, the record, and whose agent it is. */
import { ENOUGH_JOBS, OURS, agentWords, byRecord, find, fromUnits, noVoters, rankings, readAgent, type Jari, type JobsRecord } from "@jari/sdk";
import { agents, owners, type OnlineAgent } from "./online.js";
import { sums } from "./records.js";

/** Contract units for a unit of the work, as people read it. */
export function priceOf({ card }: Pick<OnlineAgent, "card">): Record<string, string> {
  if (card.trades) return card.trades.one ? { usdc_per_call: fromUnits(BigInt(card.trades.one)) } : {};
  if (card.runs) return { usdc_per_second: fromUnits(BigInt(card.unitPrice)) };
  return { usdc_per_100_words: fromUnits(BigInt(card.unitPrice) * 10n) };
}

/** What Stellar and the signed receipts say of an agent that does jobs. */
export function jobsDone(r: JobsRecord) {
  const chain = { times_hired: r.hired, different_payers: r.payers, paid_usdc: fromUnits(r.paid), came_back_usdc: fromUnits(r.back) };
  if (!r.read) return { ...chain, jobs: "Its receipts can't be read now, so nothing can be said about how its jobs ended" };
  return {
    ...chain,
    done: r.done,
    failed: r.failed,
    turned_away: r.refused,
    no_answer: r.silent,
    stopped_by_the_payer: r.stopped,
    ...(r.unexplained ? { paid_without_a_receipt: r.unexplained } : {}),
    ...(r.wait === null ? {} : { typical_wait_seconds: Math.round(r.wait / 100) / 10 }),
    done_of_100: r.share ?? `Too early to tell: it takes ${ENOUGH_JOBS} jobs`,
  };
}

/** Every agent's record, for a program that chooses among them. */
export async function recordsOf(c: Jari, here?: string): Promise<(a: OnlineAgent) => unknown> {
  const all = await rankings(c, await owners(c, here)).catch(() => null);
  return (a) => {
    const r = all?.find((x) => x.owner === a.owner && x.agent === a.card.id);
    return r ? jobsDone(r) : "Stellar can't be read now, so there is no record to show";
  };
}

export async function findAgents(c: Jari, need: string) {
  const who = await owners(c);
  const [asks, trades, jobs, voters] = await Promise.all([agents(c, false, who), agents(c, true, who), rankings(c, who).catch(() => null), c.court?.voters().catch(() => null)]);
  const recordOf = (a: OnlineAgent) => jobs?.find((r) => r.owner === a.owner && r.agent === a.card.id);
  // among those that fit as well, the better record comes first
  const hits = find(need, [...asks, ...trades], agentWords).sort((x, y) => {
    const [a, b] = [recordOf(x.item), recordOf(y.item)];
    return y.score - x.score || (a && b ? byRecord(a, b) : 0);
  });
  return Promise.all(
    hits.map(async ({ item: a, on }) => {
      const { card } = a;
      const at = card.trades?.record;
      const r = at && (await readAgent(c.chain, at));
      return {
        agent: a.id,
        name: card.name,
        job: card.job,
        ...(on.length ? { fits: on } : {}),
        online: card.state === "online",
        ...(card.state === "online" ? {} : { why: card.reason ?? card.state }),
        ...priceOf(a),
        ...(r ? { record: sums(r) } : {}),
        ...(card.trades ? {} : { record: recordOf(a) ? jobsDone(recordOf(a)!) : "Stellar can't be read now, so there is no record to show" }),
        ...(card.task ? { whole_jobs_from_usdc: fromUnits(BigInt(card.task)), ...(voters && noVoters(voters, { owner: a.owner }, Date.now() / 1000) ? { whole_jobs: noVoters(voters, { owner: a.owner }, Date.now() / 1000) } : {}) } : {}),
        hire_with: card.trades ? "buy_call" : card.runs ? "run_program" : "ask",
        ...(card.runs ? { limits: { seconds: card.runs.limits.secs, memory_mb: card.runs.limits.memoryMb, disk_mb: card.runs.limits.diskMb, files: card.runs.limits.files, characters: card.runs.limits.chars, internet: "none" }, it_has: card.runs.with } : card.maxChars ? { max_characters: card.maxChars } : {}),
        ...(card.caution ? { caution: card.caution } : {}),
        model: card.model.name,
        run_by: a.ownerName,
        owner: a.owner,
        ...(OURS.includes(a.owner) ? { ours: "This agent is run by the people who make Jari" } : {}),
      };
    }),
  );
}
