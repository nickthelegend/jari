/**
 * Whoever comes alone finds nobody to split with. So an owner can pay for one of two places in an hour's split and let it
 * wait: the next person takes the other one, and it starts. One waits at a time, and a new one only while the agent is
 * online and has a seat left. The place is the owner's own, from the owner's own wallet, and pages show it as that.
 */
import { SPLIT, fromUnits, type Split, type SplitClient } from "@jari/sdk";
import type { Agent } from "./agents.js";
import type { Say } from "./desk.js";
import type { Owner } from "./owner.js";

const SEATS = 2;
/** With less time than this left it is taken back, and a new one starts. */
const RENEW = 2 * 86_400;

export class Waits {
  /** The one that waits. null: none does. undefined: the chain has to be asked. */
  private id: bigint | null | undefined;
  private busy = false;
  private failed = "";
  constructor(
    readonly split: SplitClient,
    readonly owner: Owner,
    readonly agent: Agent,
    readonly say: Say,
    /** How long one waits, in seconds. */
    readonly secs = SPLIT.maxWait - 3600,
  ) {}

  /** Call it again and again. `room`: is the agent online, with a seat left? It never throws: a trouble is said once. */
  async keep(room: () => Promise<boolean>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.look(room);
      this.failed = "";
    } catch (e) {
      // it may have gone through all the same
      this.id = undefined;
      const { message } = e as Error;
      if (message !== this.failed) this.say({ kind: "trouble", text: `${this.agent.name}: no place of a split waits. ${message}` });
      this.failed = message;
    } finally {
      this.busy = false;
    }
  }

  private async look(room: () => Promise<boolean>) {
    const { split, owner, agent } = this;
    const plan = owner.plans(agent.id).hour;
    if (plan === undefined) return;
    const now = Math.floor(Date.now() / 1000);
    const read = this.id === undefined ? await split.mine(owner.address, now) : this.id === null ? [] : [await split.split(this.id, now)];
    // the ones nobody has joined. A split that has begun is left alone
    const alone = read.filter((s): s is Split => s?.sub === null && s.members.length === 1 && s.members[0].address === owner.address);
    const good = alone.find((s) => s.state === "waiting" && String(s.plan) === plan && s.seats === SEATS && s.periods === 1 && s.until - now > Math.min(RENEW, this.secs / 2));
    for (const s of alone) {
      if (s === good) continue;
      const tx = await owner.send((k) => split.take(k, s.id));
      this.say({ kind: "note", text: `${agent.name}: nobody took the other place in split ${s.id}, so ${fromUnits(tx.returnValue)} USDC came back`, tx: tx.hash });
    }
    this.id = good?.id ?? null;
    if (good || !(await room())) return;
    const tx = await owner.send((k) => split.start(k, { plan: BigInt(plan), periods: 1, seats: SEATS, until: now + this.secs }));
    this.id = tx.returnValue;
    this.say({ kind: "note", text: `${agent.name}: one of two places in split ${this.id} is ours, and the other one waits`, tx: tx.hash });
  }
}
