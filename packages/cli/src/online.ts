/** Who can be asked now: the agents on this computer, and everyone in the registry whose computer answers as the address that is listed. */
import { Role, nodeInfo, type AgentCard, type Jari, type NodeInfo } from "@jari/sdk";

export interface OnlineAgent {
  /** What to call it here: its folder's name, with the start of its owner's address when two share it. */
  id: string;
  card: AgentCard;
  url: string;
  owner: string;
  ownerName: string;
  info: NodeInfo;
}
/** `localhost` in somebody's listing is their computer, not this one. */
const PRIVATE = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.)/;
export const HERE = () => `http://localhost:${process.env.JARI_NODE_PORT ?? 8790}`;

export async function owners(c: Jari, here = HERE()): Promise<{ url: string; info: NodeInfo }[]> {
  const listed = (await c.registry.agents(Role.Provider))
    .filter((p) => /^https?:\/\/\S+$/.test(p.info.endpoint) && !PRIVATE.test(p.info.endpoint))
    .map((p) => ({ url: p.info.endpoint.replace(/\/$/, ""), who: p.info.who as string | null }));
  const all = await Promise.all(
    [{ url: here, who: null }, ...listed].map(async ({ url, who }) => {
      const info = await nodeInfo(url).catch(() => null);
      return info?.jari === 1 && info.market === c.market.id && (who === null || info.owner === who) ? { url, info } : null;
    }),
  );
  const seen = new Set<string>();
  return all.filter((x) => x !== null).filter((x) => !seen.has(x.info.owner) && seen.add(x.info.owner));
}
/** The ones that take questions, or with `trades` the ones that make calls instead. */
export async function agents(c: Jari, trades = false, who?: Awaited<ReturnType<typeof owners>>): Promise<OnlineAgent[]> {
  const rows = (who ?? (await owners(c))).flatMap(({ url, info }) =>
    info.agents.filter((a) => Boolean(a.trades) === trades).map((card) => ({ card, url, owner: info.owner, ownerName: info.name, info })),
  );
  return rows.map((r) => ({ ...r, id: rows.filter((o) => o.card.id === r.card.id).length > 1 ? `${r.card.id}@${r.owner.slice(0, 6)}` : r.card.id }));
}
export function pick(all: OnlineAgent[], id: string): OnlineAgent {
  const key = id.trim().toLowerCase();
  const exact = all.filter((a) => `${a.owner}/${a.card.id}`.toLowerCase() === key);
  const got = exact.length ? exact : all.filter((a) => [a.id, a.card.id, a.card.name, `${a.card.id}@${a.owner.slice(0, 6)}`].some((v) => v.toLowerCase() === key));
  if (got.length === 1) return got[0];
  if (got.length > 1) throw new Error(`Choose which "${id}" you mean. Use ${got.map((a) => `${a.owner}/${a.card.id}`).join(" or ")}.`);
  throw new Error(
    `Nobody has a "${id}" online. There is: ${
      all
        .filter((a) => a.card.state === "online")
        .map((a) => a.id)
        .join(", ") || "nobody"
    }`,
  );
}
