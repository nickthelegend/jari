/** Re-record the public Horizon pages. All new keys stay in memory. */
import { readFileSync, writeFileSync } from "node:fs";
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { connect, ensureFunded, TESTNET } from "../src/index.js";

const c = connect(JSON.parse(readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8")));
const { chain } = c;
if (chain.net.passphrase !== TESTNET.passphrase) throw new Error("These fixtures are for testnet.");
// A published Jari renter, with both the settlement hash and the ledger amount.
const index = JSON.parse(readFileSync(new URL("../src/settlements.json", import.meta.url), "utf8"));
const rent = index.rents[0];
const rental = await c.gain!.rental(rent);
if (!rental?.earned) throw new Error("The recorded rental was not earned.");
const earned = { ...rent, amount: String(rental.offer.price) };
const parent = Keypair.random(), child = Keypair.random();
const addresses = {
  parent: parent.publicKey(), child: child.publicKey(), sibling: Keypair.random().publicKey(),
  other: Keypair.random().publicKey(), ours: rent.who,
};
for (const who of [addresses.parent, addresses.other]) await ensureFunded(chain, who);
const tx = new TransactionBuilder(await chain.server.getAccount(addresses.parent), { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase })
  .addOperation(Operation.createAccount({ destination: addresses.child, startingBalance: "5" }))
  .addOperation(Operation.createAccount({ destination: addresses.sibling, startingBalance: "5" }))
  .addOperation(Operation.payment({ source: addresses.child, destination: addresses.other, asset: Asset.native(), amount: "1" }))
  .setTimeout(120).build();
tx.sign(parent, child);
const sent = await chain.send(tx, "Record customer links", undefined, Date.now());
console.log(addresses, sent.hash);

const pages: Record<string, unknown> = {};
for (const [name, address] of Object.entries({ ...addresses, incomplete: addresses.child })) {
  const limit = name === "incomplete" ? 1 : 200;
  const url = `${TESTNET.horizonUrl}/accounts/${address}/payments?order=asc&limit=${limit}`;
  for (let i = 0; ; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`Horizon returned HTTP ${r.status}.`);
    const page = await r.json();
    if (name === "ours" || page._embedded.records.some((op: { transaction_hash: string }) => op.transaction_hash === sent.hash)) {
      pages[name] = page;
      break;
    }
    if (i === 5) throw new Error("Horizon hasn't indexed the transaction yet.");
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}
writeFileSync(new URL("./fixtures/customers.json", import.meta.url), JSON.stringify({ addresses, pages, earned }, null, 2) + "\n");
