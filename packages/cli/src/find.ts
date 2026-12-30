/** `find_agents`: who fits a need, with what somebody has to know before they hire: the price, the record, and whose agent it is. */
import { OURS, agentWords, find, fromUnits, readAgent, type Jari } from "@jari/sdk";
import { agents, type OnlineAgent } from "./online.js";
import { sums } from "./records.js";

/** Contract units for a unit of the work, as people read it. */
export function priceOf({ card }: Pick<OnlineAgent, "card">): Record<string, string> {
  if (card.trades) return card.trades.one ? { usdc_per_call: fromUnits(BigInt(card.trades.one)) } : {};
  return { usdc_per_100_words: fromUnits(BigInt(card.unitPrice) * 10n) };
}

export async function findAgents(c: Jari, need: string) {
  const all = (await Promise.all([agents(c), agents(c, true)])).flat();
  return Promise.all(
    find(need, all, agentWords).map(async ({ item: a, on }) => {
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
        hire_with: card.trades ? "buy_call" : "ask",
        ...(card.maxChars ? { max_characters: card.maxChars } : {}),
        ...(card.caution ? { caution: card.caution } : {}),
        model: card.model.name,
        run_by: a.ownerName,
        owner: a.owner,
        ...(OURS.includes(a.owner) ? { ours: "This agent is run by the people who make Jari" } : {}),
      };
    }),
  );
}
