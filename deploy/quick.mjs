/**
 * For deploy/check.sh sealed, inside the container: one trading agent that seals a call right away and holds it for the
 * shortest time the contract allows. Everything but its timetable is what the real ones use.
 *   node packages/trader/quick.mjs seal|open
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { connect, readAgent } from "@jari/sdk";
import { deployment, isHome, localDir, occupy } from "@jari/node";
import { Prices, Store, Trader, followTrend, plainSay } from "./dist/index.js";

const dir = localDir(), d = deployment(), { chain, record } = connect(d);
const owner = Keypair.fromSecret(readFileSync(join(dir, "node/owner.secret"), "utf8").trim());
const open = process.argv[2] === "open";
const quick = { name: "quick", every: open ? 86_400 : 30, offset: 0, hold: 1_800, sizePct: 10, decide: async (p) => followTrend(await p.recent()) };
const store = new Store(join(dir, "trader/quick"));
const leave = await occupy(store.dir);
// a program that ends says so: a move refuses while one still runs
const end = (code) => (leave(), process.exit(code));
const t = new Trader(quick, { record, prices: new Prices(chain, d.contracts.record.feed), store, owner: owner.publicKey(), isHome: () => isHome(chain, owner.publicKey(), dir), say: plainSay });
const look = () => readAgent(chain, { contract: record.id, owner: owner.publicKey(), n: 0 });

if (!open) {
  if (!(await t.find())) await t.open(owner);
  const before = (await look()).made;
  // a call is due every 30 seconds
  for (let i = 0; i < 4 && !t.away && (await look()).made === before; i++) {
    await t.step();
    await new Promise((r) => setTimeout(r, 12_000));
  }
  const a = await look();
  plainSay(`calls ${a.made}, sealed ${a.open.length}${t.away ? ", and none from here any more" : ""}`);
  end(t.away && a.made === before ? 3 : a.made > before ? 0 : 1);
}
for (const last = Date.now() + 70 * 60_000; (await look()).open.length; await new Promise((r) => setTimeout(r, 20_000))) {
  if (Date.now() > last) throw new Error("it wasn't opened in 70 minutes");
  await t.step();
}
const a = await look();
plainSay(`calls ${a.made}, finished ${a.finished}, missed ${a.missed}`);
end(a.finished === a.made && a.missed === 0 ? 0 : 1);
