/**
 * The purse of an agent that hires others (packages/node/src/foreman.ts): a budget contract of its own, apart from the
 * wallet that earns. What is in it is all that it can ever spend. It isn't filled up again by itself: to put more in, its
 * owner writes a higher `budget` into AGENT.md.
 */
import { resolve } from "node:path";
import { fromUnits, toUnits, type Hire, type Jari } from "@jari/sdk";
import type { Candidate, Checked, HireAsked, Hirer } from "@jari/node";
import { localDir, readJson, writeJson } from "@jari/node/files";
import { Buyer } from "./buyer.js";
import { priceOf, recordsOf } from "./find.js";
import { pick, type OnlineAgent } from "./online.js";
import { plan, settleOld, workHere, type Part } from "./work.js";

export class Purse implements Hirer {
  private here = "";
  private readonly b: Buyer;
  private at: { contract: string; left: bigint } | null = null;
  constructor(
    private readonly c: Jari,
    agent: string,
    dir = resolve(localDir(), "hirer", agent),
  ) {
    this.b = new Buyer(c, dir, () => this.here);
    this.b.log.keep = false;
  }
  get budget() {
    return this.at;
  }
  async open(budget: bigint, here: string, say: (text: string, tx?: string) => void) {
    this.here = here;
    const file = resolve(this.b.dir, "purse.json");
    const step = (s: { text: string; tx?: string }) => say(s.text, s.tx);
    await this.b.connect(fromUnits(budget), step);
    const put = BigInt(readJson<{ put: string }>(file)?.put ?? budget);
    if (budget > put) await this.b.add(fromUnits(budget - put), step);
    writeJson(file, { put: String(budget > put ? budget : put) });
    await settleOld(this.b);
    await this.look();
  }
  async look() {
    if (!this.here) return;
    const s = await this.b.status();
    this.at = { contract: s.budget, left: s.revoked ? 0n : toUnits(s.in_it_usdc) };
  }
  /** Nobody who trades, nobody who hires. And no program ever runs on this computer because a stranger asked the Foreman for it. */
  private async able(): Promise<OnlineAgent[]> {
    return (await this.b.list()).filter((a) => a.card.state === "online" && !a.card.hires && !a.card.runs);
  }
  async who(): Promise<Candidate[]> {
    const [all, record] = await Promise.all([this.able(), recordsOf(this.c, this.here)]);
    return all.map((a) => ({ agent: a.id, name: a.card.name, job: a.card.job, model: a.card.model.name, usdc_per_100_words: priceOf(a).usdc_per_100_words, max_characters: a.card.maxChars ?? 0, takes: a.card.placeholder, ...(a.card.edits ? { corrects_texts: true as const } : {}), record: record(a) }));
  }
  async check(asked: HireAsked[], most: bigint): Promise<Checked> {
    const able = await this.able();
    asked = asked.map((h) => {
      try {
        return { ...h, agent: pick(able, h.agent).id };
      } catch (e) {
        throw new Error(`"${h.agent.slice(0, 40)}" can't be hired. ${(e as Error).message}`);
      }
    });
    for (const h of asked) {
      const { card } = able.find((a) => a.id === h.agent)!;
      if (card.edits !== Boolean(h.text)) throw new Error(card.edits ? `${card.name} corrects whatever it gets. Give it only the text, in "text", and no task` : `${card.name} needs a "task" that says what to do. "text" is for agents with corrects_texts`);
    }
    const w = await plan(this.b, { usdc: fromUnits(most), parts: asked.map(({ text: _, ...p }) => p) });
    const hire = (p: Part, i: number): Hire => ({
      name: p.name, agent: p.agent, agent_name: p.agent_name, owner: p.owner, state: p.state, limit_usdc: p.limit_usdc,
      ...(asked[i].reads ? { reads: asked[i].reads } : {}),
      ...(p.paid_usdc === undefined ? {} : { paid_usdc: p.paid_usdc, back_usdc: p.back_usdc }),
      ...(p.error ? { error: p.error } : {}),
      ...(p.channel ? { channel: p.channel } : {}),
      ...(p.limit_tx ? { limit_tx: p.limit_tx } : {}),
      ...(p.settle_tx ? { settle_tx: p.settle_tx } : {}),
    });
    return {
      hires: w.work.parts.map(hire),
      start: async (changed, signal) => {
        let last = "";
        const done = await workHere(this.b, w, (x) => {
          const now = x.parts.map(hire);
          const s = JSON.stringify(now);
          if (s !== last) changed(now);
          last = s;
        }, signal);
        return done.parts.map((p) => ({ what: `${p.name}, from ${p.agent_name}: ${p.state}`, text: [p.error, p.text].filter(Boolean).join("\n") || "Nothing came." }));
      },
    };
  }
}
