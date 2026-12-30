/**
 * The counts in TESTING.md come from the tests themselves, so they can't go stale.
 *
 *   pnpm test:counts                                     runs the unit suites and writes their numbers
 *   node scripts/test-counts.mjs unit --check            fails when TESTING.md says something else (CI)
 *   node scripts/test-counts.mjs contracts <file> [--check]   the same from what `cargo test` printed
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PAGE = fileURLToPath(new URL("../TESTING.md", import.meta.url));
const SUITES = ["sdk", "solver-sdk", "runner", "node", "trader", "cli", "mcp", "agent", "web"];
const [what = "unit", ...rest] = process.argv.slice(2);
const check = rest.includes("--check");
const was = readFileSync(PAGE, "utf8");
let page = was;
const put = (from, to, name) => {
  if (!from.test(page)) throw new Error(`TESTING.md has no place for ${name}`);
  page = page.replace(from, to);
};

if (what === "unit") {
  const dir = mkdtempSync(join(tmpdir(), "jari-counts-"));
  let all = 0;
  for (const s of SUITES) {
    const out = join(dir, `${s}.json`);
    execFileSync("pnpm", ["--filter", `@jari/${s}`, "run", "test", "--reporter=default", "--reporter=json", `--outputFile.json=${out}`], { stdio: ["ignore", "inherit", "inherit"] });
    const r = JSON.parse(readFileSync(out, "utf8"));
    if (!r.success) throw new Error(`@jari/${s}: a test failed, so there is nothing to write down`);
    all += r.numPassedTests;
    put(new RegExp(`(\\| \`pnpm --filter @jari/${s} test\` \\|[^|\\n]*\\| )\\*\\*\\d+/\\d+\\*\\*`), `$1**${r.numPassedTests}/${r.numTotalTests - r.numPendingTests}**`, `@jari/${s}`);
  }
  put(/\S+ unit suites \(\*\*\d+\*\* tests\)/, `${["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][SUITES.length]} unit suites (**${all}** tests)`, "the total");
} else if (what === "contracts") {
  // cargo names the crate on one stream and the result on the other: the order within each is what counts
  const text = readFileSync(rest.find((x) => !x.startsWith("-")), "utf8").replace(/\u001b\[[0-9;]*m/g, "");
  const names = [...text.matchAll(/Running \S+ \S+ \(\S*\/(?:jari|pumasi)_(\w+)-[0-9a-f]+\)/g)].map((m) => m[1]);
  const results = [...text.matchAll(/test result: (\w+)\. (\d+) passed; (\d+) failed/g)].slice(0, names.length);
  if (!names.length || results.length !== names.length || results.some((r) => r[1] !== "ok")) throw new Error(`cargo's output doesn't add up: ${names.length} suites, ${results.length} results`);
  const by = names.map((n, i) => [n, Number(results[i][2])]).filter(([, n]) => n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const sum = by.reduce((n, [, x]) => n + x, 0);
  put(/(\| `pnpm test:contracts` \|[^|\n]*\| )\*\*\d+\/\d+\*\*: [^|\n]*? \|/, `$1**${sum}/${sum}**: ${by.map(([n, x]) => `${n} ${x}`).join(", ")} |`, "the contracts");
} else throw new Error(`unit or contracts, not ${what}`);

if (page === was) console.log("TESTING.md has the right counts");
else if (check) {
  const [a, b] = [was.split("\n"), page.split("\n")];
  for (const [i, l] of b.entries()) if (l !== a[i]) console.error(`TESTING.md says   ${a[i]}\nthe tests say     ${l}\n`);
  console.error(what === "unit" ? "Run: pnpm test:counts" : "Run: pnpm test:contracts > out.txt 2>&1; node scripts/test-counts.mjs contracts out.txt");
  process.exit(1);
} else {
  writeFileSync(PAGE, page);
  console.log("TESTING.md updated");
}
