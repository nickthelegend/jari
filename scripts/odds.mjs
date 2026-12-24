/**
 * How often does an agent that only guesses keep the rent under "No gain, no rent"? Answered by playing it, many times.
 *
 *   node scripts/odds.mjs [--rounds 20000] [--moves 0.5,1,2]
 *
 * The agent throws a coin for every call: up or down, on a price that moves by chance and has no trend. A move is drawn from the
 * normal distribution; --moves are its usual sizes, in percent for an hour. It starts with 10,000, each call costs 0.1% of its
 * size and loses that size at most, and a size is 1% to 100% of what the agent has left: the rules of `record`. A week holds 168
 * calls of an hour each. The floor is what the sizes have to add up to, here in calls of the usual 1,000.
 *
 * "bets bigger to win it back" is what a guesser would do who wants the rent: after a loss the next call is large enough to make
 * up for it with one usual move, and once it is ahead and the floor is reached it makes no more. How it starts, and how much
 * bigger it bets, is tried in 12 ways; the table shows the one that worked best. The numbers are the same in every run.
 */
const arg = (n, or) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : or);
const rounds = Number(arg("--rounds", "20000"));
const moves = arg("--moves", "0.5,1,2").split(",").map(Number);
if (!(rounds > 0) || !moves.length || moves.some((m) => !(m > 0))) throw new Error("--rounds and --moves have to be above zero");
const [ACCOUNT, USUAL, COST] = [10_000, 1_000, 0.001];

/** mulberry32: small, good enough here, and the same everywhere. */
function dice(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** The share of rentals in which the owner keeps the rent. `floor`: in usual calls. `size`: of the next call, from what it has won or lost so far. */
function play({ calls, floor, move, stops, size }) {
  const next = dice(1);
  let kept = 0;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    let sizes = 0;
    const earned = () => sum > 0 && sizes >= floor * USUAL;
    for (let n = 0; n < calls && !(stops && earned()); n++) {
      const has = ACCOUNT + sum;
      if (has < 1) break;
      const s = Math.min(has, Math.max(has / 100, size(sum, has, sizes < floor * USUAL)));
      const [u, v] = [1 - next(), next()];
      sum += Math.max(-s, s * (move * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) - COST));
      sizes += s;
    }
    if (earned()) kept++;
  }
  return kept / rounds;
}
const same = () => USUAL;
const bigger = (move) =>
  [0.1, 0.3, 1].flatMap((first) => [0.5, 1, 2, 4].map((k) => (sum, has, more) => Math.max(more ? first * has : 0, (k * Math.max(0, -sum)) / move)));

const WEEK = 168;
/** Three quarters of a week's calls: what our own agents are offered with (floorOf in packages/trader/src/rules.ts). */
const FLOOR = 126;
const rows = [
  [`a week, floor ${FLOOR} calls, bets bigger to win it back`, { calls: WEEK, floor: FLOOR, stops: true, ways: bigger }],
  [`a week, floor ${FLOOR} calls, always the same size`, { calls: WEEK, floor: FLOOR, stops: true }],
  ["a week without a floor, bets bigger to win it back", { calls: WEEK, floor: 0.5, stops: true, ways: bigger }],
  ["a week, all 168 calls, always the same size", { calls: WEEK, floor: 1, stops: false }],
  ["an hour, one call", { calls: 1, floor: 0.5, stops: false }],
  ["an hour, two calls of half an hour, the second bigger", { calls: 2, floor: 0.5, stops: true, ways: bigger, part: Math.SQRT1_2 }],
];
console.log(`An agent that only guesses keeps the rent in so many of 100 rentals (${rounds.toLocaleString("en")} played for each way)\n`);
console.log("price usually moves, in an hour".padEnd(58) + moves.map((m) => `${m}%`.padStart(7)).join(""));
for (const [name, { ways = () => [same], part = 1, ...o }] of rows) {
  const best = moves.map((m) => (m / 100) * part).map((move) => Math.max(...ways(move).map((size) => play({ ...o, move, size }))));
  console.log(name.padEnd(58) + best.map((x) => (100 * x).toFixed(0).padStart(7)).join(""));
}
