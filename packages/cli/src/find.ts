/** `find_agents`: who fits a need, with what somebody has to know before they hire: the price, the record, and whose agent it is. */
import { ENOUGH_JOBS, OURS, ourWallets, agentWords, byRecord, find, fromUnits, jobPapers, jobsRecord, settledJobs, marketBooks, publishedWork, noVoters, rankings, readAgent, readCustomers, type Jari, type JobsRecord } from "@jari/sdk";
import { agents, owners, pick, type OnlineAgent } from "./online.js";
import { sums } from "./records.js";

/** Contract units for a unit of the work, as people read it. */
export function priceOf({ card }: Pick<OnlineAgent, "card">): Record<string, string> {
  if (card.trades) return card.trades.one ? { usdc_per_call: fromUnits(BigInt(card.trades.one)) } : {};
  if (card.runs) return { usdc_per_second: fromUnits(BigInt(card.unitPrice)) };
  return { usdc_per_100_words: fromUnits(BigInt(card.unitPrice) * 10n), billing: "Ten-word blocks. Finished answers round up." };
}

/** What Stellar and the signed receipts say of an agent that does jobs. */
export function jobsDone(r: JobsRecord) {
  const chain = {
    times_hired: r.hired, limits: r.limits, seats: r.seats, whole_jobs_taken: r.taken,
    hires_without_scored_outcome: r.unscored, scored_outcomes: r.counted,
    different_payers: r.payers, paid_usdc: r.payers === null ? null : fromUnits(r.paid),
    market_refunded_usdc: fromUnits(r.back), came_back_usdc: fromUnits(r.back),
  };
  if (!r.read && !r.whole) return { ...chain, jobs: "Its receipts can't be read now, so nothing can be said about how its jobs ended" };
  return {
    ...chain,
    done: r.done,
    failed: r.failures,
    stake_lost_usdc: fromUnits(r.lost),
    small_jobs_available: r.read,
    turned_away: r.refused,
    no_answer: r.read ? r.silent : null,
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
        ...(card.task
          ? {
              whole_jobs_from_usdc: fromUnits(BigInt(card.task)),
              ...(voters && noVoters(voters, { owner: a.owner }, Date.now() / 1000) ? { whole_jobs: noVoters(voters, { owner: a.owner }, Date.now() / 1000) } : {}),
            }
          : {}),
        hire_with: card.trades ? "buy_call" : card.runs ? "run_program" : "ask",
        ...(card.runs
          ? {
              limits: {
                seconds: card.runs.limits.secs,
                memory_mb: card.runs.limits.memoryMb,
                disk_mb: card.runs.limits.diskMb,
                files: card.runs.limits.files,
                characters: card.runs.limits.chars,
                internet: "none",
              },
              it_has: card.runs.with,
            }
          : card.maxChars
            ? { max_characters: card.maxChars }
            : {}),
        ...(card.caution ? { caution: card.caution } : {}),
        model: card.model.name,
        run_by: a.ownerName,
        owner: a.owner,
        ...(ourWallets(c.deployment).has(a.owner) ? { ours: "This agent is run by the people who make Jari" } : {}),
      };
    }),
  );
}

/** The staked breakdown is a subset of jobs. A missing source stays explicit. */
export async function checkAgent(c: Jari, name: string) {
  const who = await owners(c);
  const online = [...(await agents(c, false, who)), ...(await agents(c, true, who))];
  const key = name.trim().toLowerCase();
  const fallback = OURS.flatMap(publishedWork).find((x) => [x.agent, x.name, x.owner + "/" + x.agent].some((v) => v.toLowerCase() === key));
  const exact = /^(G[A-Z2-7]{55})\/([a-z0-9_-]{1,32})$/.exec(name);
  const offline = fallback ?? (exact && await c.court?.stakeOf(exact[1], exact[2]) ? { owner: exact[1], agent: exact[2], name: exact[2] } : null);
  const a = offline && !online.some((x) => x.owner === offline.owner && x.card.id === offline.agent) &&
    !online.some((x) => [x.id, x.card.id, x.card.name].some((v) => v.toLowerCase() === key))
    ? { owner: offline.owner, ownerName: offline.owner, url: "", card: { id: offline.agent, name: offline.name, trades: undefined } }
    : pick(online, name);
  const advertised = a.card.trades?.record;
  const ref = advertised && advertised.owner === a.owner && advertised.contract === c.record?.id ? advertised : null;
  const books = marketBooks(c);
  const staked = c.court?.stakeOf(a.owner, a.card.id);
  const [record, bond, work, stake] = await Promise.all([
    ref ? readAgent(c.chain, ref).catch(() => null) : null,
    ref ? c.bond?.agent(ref).catch(() => null) : null,
    Promise.all([books, staked, a.card.trades || !a.url ? null : jobPapers(a.url, a.card.id).catch(() => null)])
      .then(async ([b, whole, papers]) => a.card.trades ? null : jobsRecord(c.market.id, a.owner, a.card.name, b, papers, undefined, undefined, whole, whole?.done ? await settledJobs(c).catch(() => []) : [], c.deployment.tokens.usdc)).catch(() => null),
    staked?.catch(() => null),
  ]);
  const trading = record?.name === a.card.id ? record : null;
  const customers = await readCustomers(c, { owner: a.owner, id: a.card.id, name: a.card.name, books, stake: staked, trading: a.card.trades ? trading : undefined });
  const backing = a.card.trades ? (trading && bond?.token === c.deployment.tokens.usdc ? bond.stake : null) : stake?.stake;
  const since = trading?.firstAt ?? work?.since;
  const evidence = trading?.finished ?? work?.counted ?? 0;
  return {
    agent: a.card.id,
    name: a.card.name,
    owner: a.owner,
    run_by: ourWallets(c.deployment).has(a.owner) ? "Ours" : a.ownerName,
    ...customers,
    customer_note: (OURS.includes(a.owner) ? "For this agent of ours they are mostly wallets of our own tests. " : "") + (customers.ours ? `${customers.ours} are marked Ours. ` : "") + "Customers are paying addresses. Links cannot identify who controls them. No link found doesn't prove two people. An incomplete check may miss links.",
    since: since ? new Date(since * 1000).toISOString() : null,
    record: trading ? { wins: trading.won, losses: trading.lost, missed: trading.missed } : null,
    jobs: work && (work.read || work.whole) ? { ...jobsDone(work), not_done: work.failures + work.silent, stopped: work.read ? work.stopped : null, unexplained: work.read ? work.unexplained : null } : null,
    staked_jobs: stake ? { done: stake.done, not_done: stake.late + stake.failed, late: stake.late, lost_usdc: fromUnits(stake.lost), undecided: stake.undecided } : null,
    stake_usdc: backing == null ? null : fromUnits(backing),
    votes_lost: stake?.failed ?? null,
    ...(evidence < ENOUGH_JOBS ? { warning: "There is too little history to judge this agent." } : {}),
  };
}
