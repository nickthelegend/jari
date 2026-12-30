/**
 * What the owner's program does about staked jobs and votes. The ledger here is a small one in memory that keeps the contract's rules as far as
 * this program meets them; the real contract is played on testnet by `pnpm record:court`, with this same program.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COURT, courtJobId, courtNow, courtSeal, courtTerms, textHash, type CourtBallot, type CourtJob, type CourtVote, type Hex, type Stake, type Submitted } from "@jari/sdk";
import { findAgents, parseAgent } from "../../src/agents.js";
import { SPENT } from "../../src/claude.js";
import { Court, NEEDS, leaves, type CourtChain, type CourtOn } from "../../src/court.js";
import type { Opinion } from "../../src/opinion.js";

const U = 10_000_000n;
const T0 = 1_798_000_000;
const id = StrKey.encodeContract(Buffer.alloc(32, 9));
const [me, ana, other] = [Keypair.random(), Keypair.random(), Keypair.random()];
const no = (name: string) => new Error(`court.${name} (Error(Contract, #1))`);

class Ledger {
  t = T0;
  n = 0;
  calls: string[] = [];
  book = new Map<string, Stake>();
  all = new Map<Hex, CourtJob>();
  texts = new Map<Hex, { text: string | null; answer: string | null }>();
  duties: Hex[] = [];
  /** Runs before a call goes through, and may throw. */
  before: (what: string, args: any[]) => void = () => {};
  private tx = async <T>(what: string, args: any[], f: () => T): Promise<Submitted<T>> => {
    this.before(what, args);
    const returnValue = f();
    this.calls.push(what);
    return { hash: `${what}-${this.calls.length}`, ledger: 1, returnValue, latencyMs: 0 };
  };
  private at(jobId: Hex, can: string): CourtJob {
    const j = this.all.get(jobId)!;
    if (!(courtNow(j, this.t).can as string[]).includes(can)) throw no("WrongStep");
    return j;
  }
  order(over: Partial<CourtJob> & { text?: string } = {}, text = "Name three rivers."): Hex {
    const jobId = courtJobId(ana.publicKey(), String(this.n++).padStart(64, "0"));
    const price = over.price ?? U;
    this.texts.set(jobId, { text, answer: null });
    const { part, fee } = courtTerms(price);
    this.all.set(jobId, {
      id: jobId, payer: ana.publicKey(), person: ana.publicKey(), owner: me.publicKey(), agent: "helper", price, fee, part, answer: null, madeAt: this.t, due: this.t + 900, until: this.t + 2_000,
      step: "open", askedAt: 0, round: 0, ballots: [], sealBy: 0, openBy: 0, end: null, ...over, text: textHash(text),
    });
    return jobId;
  }
  /** Somebody else's job in a vote, with this owner's voter among the three. */
  vote(answer = "Rhine, Nile, Han."): Hex {
    const jobId = this.order({ owner: other.publicKey(), step: "voting", askedAt: this.t, sealBy: this.t + 3_600, openBy: this.t + 7_200, ballots: [me, other, ana].map((k): CourtBallot => ({ owner: k.publicKey(), agent: "helper", put: 1n, seal: null, done: null })) });
    this.all.get(jobId)!.answer = textHash(answer);
    this.texts.get(jobId)!.answer = answer;
    this.duties.push(jobId);
    return jobId;
  }
  stakeOf(agent = "helper") {
    return this.book.get(agent);
  }
  chain: CourtChain = {
    id,
    stakes: async (of) => of.map((a) => { const s = this.book.get(a.agent); return s && a.owner === me.publicKey() ? { ...s } : null; }),
    jobs: async (ids) => ids.map((i) => structuredClone(this.all.get(i) ?? null)),
    voters: async () => [],
    words: async (j) => ({ ...this.texts.get(j.id)!, votes: [], paid: null, steps: [] }),
    ordersFor: async (owner) => ({ upTo: 5, orders: [...this.all.values()].filter((j) => !owner || j.owner === owner).map((j) => ({ id: j.id, agent: j.agent, payer: j.payer, person: j.person, price: j.price, due: j.due, until: j.until, text: "", tx: "" })) }),
    dutiesOf: async () => ({ upTo: 7, duties: this.duties.map((d) => ({ id: d, agent: "helper", sealBy: 0 })) }),
    stake: (_, agent, amount) => this.tx("stake", [agent, amount], () => {
      const s = this.book.get(agent) ?? { owner: me.publicKey(), agent, stake: 0n, held: 0n, free: 0n, leaving: 0n, leavesAt: 0, votes: false, running: 0, done: 0, late: 0, failed: 0, undecided: 0, lost: 0n, voted: 0, agreed: 0, silent: 0 };
      this.book.set(agent, { ...s, stake: s.stake + amount, free: s.free + amount });
      return null;
    }),
    leave: (_, agent, amount) => this.tx("leave", [agent, amount], () => (Object.assign(this.book.get(agent)!, { leaving: amount, leavesAt: amount ? this.t + COURT.wait : 0 }), null)),
    withdraw: (_, _o, agent) => this.tx("withdraw", [agent], () => { const s = this.book.get(agent)!; const out = s.leaving; Object.assign(s, { stake: s.stake - out, leaving: 0n, leavesAt: 0 }); return out; }),
    enlist: (_, agent) => this.tx("enlist", [agent], () => ((this.book.get(agent)!.votes = true), null)),
    take: (_, j) => this.tx("take", [j], () => {
      const x = this.at(j, "take");
      const s = this.book.get(x.agent)!;
      const { reserve } = courtTerms(x.price);
      if (s.free < reserve) throw no("NotFree");
      Object.assign(s, { held: s.held + reserve, free: s.free - reserve });
      x.step = "taken";
      return null;
    }),
    deliver: (_, j, answer) => this.tx("deliver", [j, answer], () => { Object.assign(this.at(j, "deliver"), { step: "answered", answer: textHash(answer) }); this.texts.get(j)!.answer = answer; return null; }),
    draw: (_, j, sig) => this.tx("draw", [j, sig], () => (this.at(j, "draw"), null)),
    seal: (_, j, seal) => this.tx("seal", [j, seal], () => { const b = this.at(j, "seal").ballots.find((x) => x.owner === me.publicKey())!; if (b.seal) throw no("Voted"); b.seal = seal; return null; }),
    open: (_, j, voter, v) => this.tx("open", [j, voter, v], () => { const b = this.at(j, "open").ballots.find((x) => x.owner === voter)!; if (b.seal !== courtSeal(id, j, voter, v)) throw no("BadSeal"); b.done = v.done; return null; }),
    end: (_, j) => this.tx("end", [j], () => { const x = this.at(j, "end"); x.end = x.step === "taken" ? "late" : x.step === "answered" ? "quiet" : "undecided"; x.step = "over"; return x.end; }),
  };
}

let l: Ledger;
let dir: string;
let said: string[];
let runs: { text: string; signal: AbortSignal }[];
let answer: () => Promise<string>;
let opinions: { job: string; answer: string }[];
let opinion: Opinion;
beforeEach(() => {
  l = new Ledger();
  dir = mkdtempSync(join(tmpdir(), "jari-court-"));
  said = [];
  runs = [];
  opinions = [];
  answer = async () => "Rhine, Nile, Han.";
  opinion = { done: false, reason: "Only two rivers." };
});
type W = CourtOn["agents"][number];
const helper = (staked: W["staked"] = { task: U / 2n, stake: 10n * U, votes: false }): W => ({
  id: "helper", name: "Helper", maxChars: 6_000, staked,
  state: () => ({ state: "online" }),
  run: async function* (text, signal) {
    runs.push({ text, signal });
    yield { type: "text", delta: await answer() };
  },
  think: async (job, a) => (opinions.push({ job, answer: a }), opinion),
});
const court = (over: Partial<CourtOn> = {}) =>
  new Court({ court: l.chain, owner: { address: me.publicKey(), send: (f) => f(me) }, agents: [helper()], file: join(dir, "court.json"), say: (h) => said.push(h.text), now: () => l.t, drand: async () => "ab".repeat(96), ...over });
/** Looks until nothing more happens. */
const look = async (c: Court, times = 4) => {
  for (let i = 0; i < times; i++) {
    await c.tick();
    await new Promise((r) => setTimeout(r, 1));
  }
};

describe("a paid job", () => {
  it("is taken, done and handed in, and ended when nobody objects", async () => {
    const c = court();
    const j = l.order();
    await look(c);
    expect(l.calls).toEqual(["stake", "take", "deliver"]);
    expect(runs[0].text).toContain("Name three rivers.");
    expect(l.texts.get(j)!.answer).toBe("Rhine, Nile, Han.");
    l.t += 2_000;
    await look(c);
    expect(l.calls.at(-1)).toBe("deliver");
    l.t += 1;
    await look(c);
    expect([l.all.get(j)!.end, l.calls.at(-1)]).toEqual(["quiet", "end"]);
    const n = l.calls.length;
    await look(c);
    expect(l.calls).toHaveLength(n);
  });
  it("is left alone when it doesn't fit, and it says why once", async () => {
    const o = { price: U, due: T0 + 900, text: "Hi" };
    const at = { now: T0, running: 0, lost: 0 };
    const stake = { free: 10n * U };
    expect(leaves(o, helper(), stake, at)).toBeNull();
    expect(leaves(o, helper({ stake: U, votes: true }), stake, at)).toMatch(/takes no whole jobs/);
    expect(leaves({ ...o, price: U / 2n - 1n }, helper(), stake, at)).toMatch(/works from 0.5/);
    expect(leaves({ ...o, due: T0 + NEEDS - 1 }, helper(), stake, at)).toMatch(/too little time/);
    expect(leaves({ ...o, text: "x".repeat(6_000) }, helper(), stake, at)).toMatch(/too long/);
    expect(leaves(o, { ...helper(), state: () => ({ state: "offline", reason: "No key" }) }, stake, at)).toBe("No key");
    expect(leaves(o, helper(), { free: courtTerms(U).reserve - 1n }, at)).toMatch(/stake is free/);
    expect(leaves(o, helper(), null, at)).toMatch(/stake is free/);
    expect(leaves(o, helper(), stake, { ...at, running: 3 })).toMatch(/3 already/);
    expect(leaves(o, helper(), stake, { ...at, lost: 2 })).toMatch(/two votes/);

    const c = court();
    l.order({ price: 100n });
    l.order({ agent: "somebody" });
    await look(c);
    expect(l.calls).toEqual(["stake"]);
    expect(said.filter((s) => /left alone/.test(s))).toHaveLength(1);
  });
  it("no more at once than its stake covers", async () => {
    answer = () => new Promise(() => {});
    const c = court({ agents: [helper({ task: 1n, stake: 5_200_000n, votes: false })] });
    for (let i = 0; i < 3; i++) l.order();
    await look(c);
    expect(l.calls.filter((x) => x === "take")).toHaveLength(2);
  });
  it("goes on after a restart, and is handed in once", async () => {
    answer = () => new Promise(() => {});
    const first = court();
    const j = l.order();
    await look(first);
    expect(l.all.get(j)!.step).toBe("taken");
    answer = async () => "Rhine, Nile, Han.";
    await look(court());
    expect(l.calls).toEqual(["stake", "take", "deliver"]);
    expect(runs).toHaveLength(2);
  });
  it("a model that fails is asked again, nothing half is handed in, and after the date the stake is lost", async () => {
    answer = async () => {
      throw new Error("The model stopped");
    };
    const c = court();
    const j = l.order();
    await look(c);
    expect(runs.length).toBeGreaterThan(1);
    expect(said.filter((s) => /The model stopped/.test(s))).toHaveLength(1);
    answer = async () => "  ";
    await look(c);
    expect(l.all.get(j)!.step).toBe("taken");
    l.t += 901;
    await look(c);
    expect(l.all.get(j)!.end).toBe("late");
  });
  it("an answer that is too long is cut to what the contract holds", async () => {
    answer = async () => "ä".repeat(9_000);
    const j = l.order();
    await look(court());
    const got = l.texts.get(j)!.answer!;
    expect(Buffer.byteLength(got)).toBeLessThanOrEqual(COURT.maxAnswer);
    expect(got).toMatch(/cut here/);
  });
  it("after two votes against it in a day it takes no more until a day has passed", async () => {
    const c = court();
    for (let i = 0; i < 2; i++) {
      const j = l.order();
      await look(c);
      Object.assign(l.all.get(j)!, { step: "over", end: "notDone", askedAt: l.t });
      await look(c);
    }
    const j = l.order();
    await look(c);
    expect(l.all.get(j)!.step).toBe("open");
    Object.assign(l.all.get(j)!, { due: l.t + 2 * COURT.wait, until: l.t + 3 * COURT.wait });
    l.t += COURT.wait + 1;
    await look(c);
    expect(l.all.get(j)!.step).toBe("answered");
  });
});

describe("a vote", () => {
  const voter = () => court({ agents: [helper({ stake: 2n * U, votes: true })] });
  const sealed = (j: Hex) => l.all.get(j)!.ballots[0].seal;
  /** The other two have sealed as well. */
  const others = (j: Hex) => l.all.get(j)!.ballots.slice(1).forEach((b) => (b.seal = "aa"));
  it("is sealed, opened when all three are, and names one reason", async () => {
    const c = voter();
    const j = l.vote();
    await look(c);
    expect(l.calls).toEqual(["stake", "enlist", "seal"]);
    expect(opinions).toEqual([{ job: "Name three rivers.", answer: "Rhine, Nile, Han." }]);
    expect(sealed(j)).toMatch(/^[0-9a-f]{64}$/);
    others(j);
    let sent: CourtVote | undefined;
    l.before = (what, a) => void (what === "open" && (sent = a[2]));
    await look(c);
    expect(sent).toMatchObject({ done: false, reason: "Only two rivers." });
    expect(l.all.get(j)!.ballots[0].done).toBe(false);
  });
  it("has its salt on disk before anybody sees the seal, and a restart can still open it", async () => {
    const j = l.vote();
    let onDisk = "";
    l.before = (what) => void (what === "seal" && (onDisk = readFileSync(join(dir, "court.json"), "utf8")));
    await look(voter());
    const v = (JSON.parse(onDisk) as { votes: Record<Hex, CourtVote> }).votes[j];
    expect(courtSeal(id, j, me.publicKey(), v)).toBe(sealed(j));
    others(j);
    await look(voter());
    expect(l.calls.at(-1)).toBe("open");
    expect(opinions).toHaveLength(1);
  });
  it("whose sending failed is sent again as it was, without a second thought", async () => {
    let fail = true;
    const seals: Hex[] = [];
    l.before = (what, a) => {
      if (what !== "seal") return;
      seals.push(a[1]);
      if (fail) throw new Error("fetch failed");
    };
    l.vote();
    const c = voter();
    await look(c, 2);
    fail = false;
    opinion = { done: true, reason: "Changed my mind." };
    await look(c, 1);
    expect(new Set(seals).size).toBe(1);
    expect(opinions).toHaveLength(1);
  });
  it("about words that nobody can read isn't given", async () => {
    const j = l.vote();
    l.texts.get(j)!.answer = null;
    await look(voter());
    expect(opinions).toHaveLength(0);
    expect(sealed(j)).toBeNull();
    expect(said.join()).toMatch(/no vote about it/);
  });
  it("isn't given once the day's money for Claude is used up. The case still ends when its hour is over", async () => {
    const spent = { ...helper({ stake: 2n * U, votes: true }), think: () => Promise.reject(new Error(SPENT)) };
    const c = court({ agents: [spent], keeper: true });
    const [a, b] = [l.vote(), l.vote("Another answer.")];
    await look(c);
    expect([sealed(a), sealed(b), l.all.get(a)!.step]).toEqual([null, null, "voting"]);
    expect(said.join()).toContain(SPENT);
    l.t += 3_601;
    await look(c);
    // nobody voted, so the contract gives each side its own back (no_majority_and_everybody_has_their_own_back)
    expect([a, b].map((j) => [l.all.get(j)!.step, l.all.get(j)!.end])).toEqual([["over", "undecided"], ["over", "undecided"]]);
  });
  it("isn't opened by a program that didn't seal it", async () => {
    const j = l.vote();
    l.all.get(j)!.ballots[0].seal = "bb".repeat(32);
    others(j);
    await look(voter());
    expect(l.calls).not.toContain("open");
    expect(said.join()).toMatch(/another program/);
  });
  it("comes after the hour has passed too, but no seal does", async () => {
    const j = l.vote();
    l.t += 3_601;
    await look(voter());
    expect(sealed(j)).toBeNull();
    expect(opinions).toHaveLength(0);
  });
  it("is drawn once drand's round is out", async () => {
    const j = l.order({ step: "voting", askedAt: T0, round: 35_065_622 });
    l.t = 1_692_803_367 + 35_065_621 * 3;
    l.all.get(j)!.askedAt = l.t - 40;
    await look(court(), 1);
    expect(l.calls).toEqual(["stake"]);
    l.t += 3;
    await look(court(), 1);
    expect(l.calls).toEqual(["stake", "draw"]);
  });
});

describe("others press first", () => {
  it("and nobody hears about it", async () => {
    const j = l.order({ step: "answered", until: T0 - 1 });
    l.before = (what) => {
      if (what === "end") throw no("WrongStep");
    };
    await look(court());
    expect(said.filter((s) => /WrongStep/.test(s))).toEqual([]);
    expect(l.all.get(j)!.step).toBe("answered");
  });
  it("a keeper ends the jobs of strangers, and anybody else leaves them alone", async () => {
    const j = l.order({ owner: other.publicKey(), step: "taken", due: T0 - 1 });
    await look(court());
    expect(l.all.get(j)!.step).toBe("taken");
    await look(court({ keeper: true, file: join(dir, "keeper.json") }));
    expect(l.all.get(j)!.end).toBe("late");
  });
});

describe("the stake", () => {
  const has = (stake: bigint, votes = false) => court({ agents: [helper({ stake, votes })] });
  it("is put there once, and what is lost isn't filled up again", async () => {
    await look(has(2n * U, true));
    expect([l.calls, l.stakeOf()!.stake]).toEqual([["stake", "enlist"], 2n * U]);
    Object.assign(l.stakeOf()!, { stake: U, lost: U });
    await look(has(2n * U, true));
    expect(l.calls).toHaveLength(2);
    // a higher number adds the difference
    await look(has(3n * U, true));
    expect(l.stakeOf()!.stake).toBe(2n * U);
  });
  it("isn't paid twice when the ledger doesn't show it", async () => {
    await look(has(2n * U));
    l.book.clear();
    await look(has(2n * U));
    expect(l.calls).toEqual(["stake"]);
  });
  it("isn't put behind an agent that is offline", async () => {
    let state: "online" | "offline" = "offline";
    const c = court({ agents: [{ ...helper({ stake: 2n * U, votes: false }), state: () => ({ state }) }] });
    await look(c);
    expect(l.calls).toEqual([]);
    state = "online";
    await look(c);
    expect(l.calls).toEqual(["stake"]);
  });
  it("is bought first when the wallet is short, and once for each start", async () => {
    let short = true;
    const buy = vi.fn(async () => (short ? { hash: "bought" } : null));
    const c = court({ agents: [helper({ stake: 2n * U, votes: false })], buy });
    l.before = (what) => {
      if (what === "stake" && short) throw new Error("not enough USDC");
    };
    await look(c);
    expect(buy).toHaveBeenCalledExactlyOnceWith(2n * U);
    expect(said.join()).toMatch(/bought test USDC for its stake.*not enough USDC/);
    short = false;
    await look(c);
    expect(l.calls).toEqual(["stake"]);
  });
  it("is put into a new contract again, whatever the old one had", async () => {
    await look(has(2n * U));
    l.book.clear();
    l.chain = { ...l.chain, id: StrKey.encodeContract(Buffer.alloc(32, 8)) };
    await look(has(2n * U));
    expect(l.calls).toEqual(["stake", "stake"]);
  });
  it("with stake: 0 it leaves, and comes back a day later", async () => {
    await look(has(2n * U));
    l.stakeOf()!.held = U / 2n;
    await look(has(0n));
    expect([l.calls.at(-1), l.stakeOf()!.leaving]).toEqual(["leave", (3n * U) / 2n]);
    l.t += COURT.wait;
    await look(has(0n), 1);
    expect([l.calls.at(-1), l.stakeOf()!.stake]).toEqual(["withdraw", U / 2n]);
    // and a job's part follows when the job is over
    l.stakeOf()!.held = 0n;
    await look(has(0n));
    expect(l.stakeOf()!.leaving).toBe(U / 2n);
  });
  it("an owner who wants out and changes their mind stays, without paying again", async () => {
    await look(has(2n * U, true));
    await look(has(0n));
    l.stakeOf()!.votes = false;
    await look(has(2n * U, true));
    expect(l.calls).toEqual(["stake", "enlist", "leave", "leave", "enlist"]);
    expect([l.stakeOf()!.leaving, l.stakeOf()!.stake]).toEqual([0n, 2n * U]);
  });
  it("too little to vote is said", async () => {
    await look(has(U / 2n, true));
    expect(l.calls).toEqual(["stake"]);
    expect(said.join()).toMatch(/can't vote/);
  });
});

describe("AGENT.md", () => {
  const file = (more: string, model = "claude-haiku-5-5") => parseAgent(`---\nname: Helper\njob: Helps with lists\nmodel: ${model}\nprice: 0.01\nhour: 0.10 for 20\nweek: 1 for 300\n${more}\n---\nYou help people with short lists.`, "/x/helper");
  it("lets one agent of an owner vote, and says so before any stake is paid", () => {
    const all = mkdtempSync(join(tmpdir(), "jari-voting-"));
    const put = (name: string, more: string) => {
      mkdirSync(join(all, name), { recursive: true });
      writeFileSync(join(all, name, "AGENT.md"), `---\nname: ${name}\njob: Helps with lists\nmodel: claude-haiku-5-5\nprice: 0.01\nhour: 0.10 for 20\nweek: 1 for 300\n${more}\n---\nYou help people with short lists.`);
    };
    put("ann", "stake: 2\nvotes: yes");
    put("bob", "stake: 2\nvotes: yes");
    expect(() => findAgents([all])).toThrow("ann and bob say votes: yes. An owner has one voting agent");
    put("bob", "task: 0.50\nstake: 2");
    expect(findAgents([all]).map((a) => a.staked?.votes)).toEqual([true, false]);
  });
  it("says what the agent takes and what stands behind it", () => {
    expect(file("").staked).toBeUndefined();
    expect(file("task: 0.50\nstake: 5\nvotes: yes").staked).toEqual({ task: U / 2n, stake: 5n * U, votes: true });
    expect(file("stake: 2\nvotes: yes", "qwen3.5-2b").staked).toEqual({ stake: 2n * U, votes: true });
    expect(file("stake: 0").staked).toEqual({ stake: 0n, votes: false });
  });
  it("and every mistake is named", () => {
    expect(() => file("task: 0.50")).toThrow(/line 8: task needs a stake/);
    expect(() => file("votes: yes")).toThrow(/votes needs a stake/);
    expect(() => file("task: 0.5\nstake: 0")).toThrow(/leaves/);
    expect(() => file("task: 26\nstake: 100")).toThrow(/at most 25/);
    expect(() => file("task: 1\nstake: 0.25")).toThrow(/0.26 at least, for one job of 1/);
    expect(() => file("stake: 0.99\nvotes: yes")).toThrow(/1 at least, for an agent that votes/);
    expect(() => file("stake: much")).toThrow(/amount of USDC/);
    expect(() => file("task: 1\nstake: 5\nedits: yes", "qwen3.5-2b")).toThrow(/takes no whole jobs/);
    expect(() => file("stake: 5\nvotes: yes\naddress: http://localhost:11434/v1", "qwen3:8b")).toThrow(/votes works with/);
  });
});
