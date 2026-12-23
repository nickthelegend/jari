/**
 * Two agents without a rule. Claude Haiku reads the same Reflector prices as the two plain rules, picks a coin and a
 * direction, and says why in one line. Nobody can work its calls out from the code, not even with the same prompt. Hunch
 * looks for the clearest move, wherever it is; Laggard for the coin that is behind the other three.
 *
 * They use the owner's own API key and share one daily limit with the owner's other Claude agents. Without a key, or with
 * the limit used up, they seal nothing and say so: a skipped call is no call, and no rule steps in for it.
 */
import { resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { RECORD, type Coin } from "@jari/sdk";
import { SPENT, Spend, costUsd, localDir, mostUsd } from "@jari/node";
import type { History, Prices, Tick } from "./prices.js";
import type { Idea } from "./rules.js";

const MODEL = "claude-haiku-5-5";
/** Thinking counts too. With the prices it reads, one answer costs a third of a cent at most. */
const MAX_TOKENS = 3000;
/** What the API adds around a request, in tokens. */
const AROUND = 1500;
const WHY = 180;

const systemOf = (time: string, look: string) => `You make one call on a price for a public track record. Pick one coin of the four and say whether its price will be higher or lower ${time} from now.
You get their prices from Reflector, an oracle on Stellar: one an hour for the last twelve hours, and one every five minutes for the last hundred minutes.
The call begins 5 to 10 minutes from now, and costs 0.1% of its size. ${look}
why: one sentence of at most 25 words for the people who rent you, naming what you saw in these prices. Use only numbers you can see or work out from them. You have no news, so name none. No advice to buy or sell.`;

const FORMAT = jsonSchemaOutputFormat({
  type: "object",
  properties: { coin: { type: "string", enum: [...RECORD.coins] }, direction: { type: "string", enum: ["up", "down"] }, why: { type: "string" } },
  required: ["coin", "direction", "why"],
  additionalProperties: false,
} as const);

const time = (at: number) => new Date(at * 1000).toISOString().slice(11, 16);
const line = (t: Tick[]) => t.map((p) => `${time(p.at)} ${Number(p.price.toPrecision(7))}`).join(", ");
export const askFor = (hours: History, minutes: History) => RECORD.coins.map((c) => `${c}, US dollars, UTC\nby the hour: ${line(hours[c])}\nby five minutes: ${line(minutes[c])}`).join("\n\n");

/** What it answered, or an error: an answer that isn't a call never becomes one. */
export function toIdea(x: unknown): Idea {
  const a = x as { coin?: unknown; direction?: unknown; why?: unknown } | null;
  if (!a || !(RECORD.coins as readonly unknown[]).includes(a.coin) || (a.direction !== "up" && a.direction !== "down") || typeof a.why !== "string" || !a.why.trim()) throw new Error("Claude's answer isn't a call");
  const why = a.why.replace(/\s+/g, " ").trim();
  return { coin: a.coin as Coin, up: a.direction === "up", why: why.length > WHY ? `${why.slice(0, WHY - 1).trimEnd()}…` : why };
}

let spend: Spend | undefined;
let client: Anthropic | undefined;
async function ask(system: string, prices: Prices): Promise<Idea> {
  const content = askFor(await prices.hourly(12), await prices.recent());
  spend ??= new Spend(resolve(localDir(), "node/spend.json"), undefined, "hunch"); // the program's name in the file, from when it had one such agent
  const settle = spend.hold(mostUsd(MODEL, Buffer.byteLength(system + content + JSON.stringify(FORMAT)) + AROUND, MAX_TOKENS));
  if (!settle) throw new Error(`${SPENT}, so it skips this call`);
  // each try would be paid for on its own, so the next look is the next try
  client ??= new Anthropic({ maxRetries: 0, timeout: 60_000 });
  let cost: number | undefined; // undefined counts as the most it can cost
  try {
    const m = await client.messages.create({ model: MODEL, max_tokens: MAX_TOKENS, system, output_config: { effort: "low", format: FORMAT }, messages: [{ role: "user", content }] });
    cost = costUsd(MODEL, m.usage);
    if (m.stop_reason !== "end_turn") throw new Error(`Claude gave no call (${m.stop_reason})`);
    return toIdea(JSON.parse(m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("")));
  } catch (e) {
    if (e instanceof Anthropic.APIError && (e.status ?? 0) >= 400 && (e.status ?? 0) < 500) cost = 0;
    if (e instanceof Anthropic.AuthenticationError) throw new Error("the owner's API key was refused");
    throw e;
  } finally {
    settle(cost);
  }
}

export const hunch = (p: Prices) => ask(systemOf("two hours", "Pick the coin where you expect the clearest move beyond that cost."), p);
export const laggard = (p: Prices) =>
  ask(
    systemOf(
      "one hour",
      "These four mostly move together. Your view: a coin that is behind the other three catches up with them. Find the one that moved least, or the other way, while the others moved, and call that it follows them. When none is clearly behind, take the nearest to it and say in why that it is a weak one.",
    ),
    p,
  );
