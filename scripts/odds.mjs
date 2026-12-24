/**
 * How often does an agent that only guesses keep the rent under "No gain, no rent"? Answered by playing it, many times.
 *
 *   node scripts/odds.mjs [--rounds 40000] [--moves 0.5,1,2]
 *
 * The agent throws a coin for every call: up or down, on a price that moves by chance and has no trend. A move is drawn from the
 * normal distribution; --moves are its usual sizes, in percent for one call. Each call costs 0.1% of its size, as in `record`,
 * and all calls have the same size. A week holds 168 calls of an hour each.
 *
 * "stops when it is ahead" is the best a guesser can do against the rule: after the first call that puts the sum above zero, and
 * once the floor is reached, it makes no more. The numbers are the same in every run: the dice start from the same number.
 */
const arg = (n, or) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : or);
const rounds = Number(arg("--rounds", "40000"));
const moves = arg("--moves", "0.5,1,2").split(",").map(Number);
if (!(rounds > 0) || !moves.length || moves.some((m) => !(m > 0))) throw new Error("--rounds and --moves have to be above zero");
const COST = 0.1;

/** mulberry32: small, good enough here, and the same everywhere. */
function dice(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** The share of rentals in which the owner keeps the rent. `floor`: that many calls at least, or it goes back. */
export function kept({ calls, floor, move, stops }) {
  const next = dice(1);
  let kept = 0;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    let n = 0;
    while (n < calls) {
      const [u, v] = [1 - next(), next()];
      sum += move * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) - COST;
      n++;
      if (stops && sum > 0 && n >= floor) break;
    }
    if (sum > 0 && n >= floor) kept++;
  }
  return kept / rounds;
}

const rows = [
  ["an hour: one call", { calls: 1, floor: 1, stops: false }],
  ["a week without a floor, stops when it is ahead", { calls: 168, floor: 1, stops: true }],
  ["a week, floor 100 calls, stops when it is ahead", { calls: 168, floor: 100, stops: true }],
  ["a week, floor 150 calls, stops when it is ahead", { calls: 168, floor: 150, stops: true }],
  ["a week, makes all 168 calls", { calls: 168, floor: 168, stops: false }],
];
console.log(`An agent that only guesses keeps the rent in so many of 100 rentals (${rounds.toLocaleString("en")} played for each number)\n`);
console.log("price usually moves, per call".padEnd(52) + moves.map((m) => `${m}%`.padStart(7)).join(""));
for (const [name, o] of rows) console.log(name.padEnd(52) + moves.map((move) => (100 * kept({ ...o, move })).toFixed(0).padStart(7)).join(""));
