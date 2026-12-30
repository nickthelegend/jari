/**
 * What the coin flippers can tell and what they can't, by playing it: agents whose skill is known, 1,000 of each, on a price that moves by
 * chance (0.6% in a usual hour). The numbers in docs/LUCK.md come from here, and they are the same in every run.
 *
 *   pnpm odds:luck       about a minute
 */
import { LUCK, RECORD, luckOf, outcome, type AgentRecord, type Call } from "../packages/sdk/src/index.ts";

const HOUR = 3600;
const SIZE = RECORD.account / 10n;
const FROM = 10n ** 18n;
const ROUNDS = 1000;
interface Made {
  move: number;
  up: boolean;
  at?: number;
}
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
/** mulberry32, as in odds.mjs. */
function dice(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const usual = (next: () => number, size = 0.6) => size * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
function asGood(list: Made[], n: number): number {
  let result = 0n;
  const calls = list.map(({ move, up, at }, index) => {
    const to = FROM + (FROM * BigInt(Math.round(move * 1e8))) / 10n ** 10n;
    const c = { index, size: SIZE, startsAt: at ?? index * HOUR, endsAt: (at ?? index * HOUR) + HOUR, state: "opened", result: outcome(SIZE, up, FROM, to), flipped: outcome(SIZE, !up, FROM, to) };
    result += c.result;
    return c as Call;
  });
  return luckOf({ contract: "odds", owner: "odds", n, finished: calls.length, result } as AgentRecord, calls)!.asGood!;
}
/** Right in `share` of its calls, whatever the price does. */
const right = (share: number, calls: number) => (next: () => number) => many(calls, () => {
  const move = usual(next);
  return { move, up: next() < share ? move > 0 : move < 0 };
});

const MARKS = [LUCK.rare, 50, 500];
console.log(`Of 1,000 such agents, so many have at most ${MARKS.join(", ")} of 1,000 flippers as good as them\n`);
const row = (name: string, play: (next: () => number) => Made[]) => {
  const got = many(ROUNDS, (n) => asGood(play(dice(n + 1)), n));
  console.log(name.padEnd(52) + MARKS.map((m) => String(got.filter((x) => x <= m).length).padStart(6)).join(""));
};
row("tosses a coin, 40 calls", right(0.5, 40));
for (const n of [30, 100, 500]) row(`right 55 times in 100, ${n} calls`, right(0.55, n));
for (const n of [30, 100, 250]) row(`right 60 times in 100, ${n} calls`, right(0.6, n));
row("always says up, three calls at once, 120 calls", (next) => {
  const path = [0];
  for (let i = 0; i < 122; i++) path.push(path.at(-1)! + usual(next, 0.35));
  return many(120, (i) => ({ move: path[i + 3] - path[i], up: true, at: (i * HOUR) / 3 }));
});
row("always says up while prices rise 0.05% an hour, 150", (next) => many(150, () => ({ move: 0.05 + usual(next), up: true })));

const ROUNDS_LOOKED = 300;
let seen = 0;
for (let r = 0; r < ROUNDS_LOOKED; r++) {
  const all = right(0.5, 150)(dice(r + 5000));
  if (many(121, (i) => 30 + i).some((n) => asGood(all.slice(0, n), r) <= LUCK.rare)) seen++;
}
console.log(`\nOf 100 agents that toss a coin, ${Math.round((100 * seen) / ROUNDS_LOOKED)} show ${LUCK.rare} or fewer at some moment between their 30th call and their 150th`);
