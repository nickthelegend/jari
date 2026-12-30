/** Advance the testnet settlement index while RPC still has the intervening ledgers. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "../src/deployments.js";
import { TESTNET } from "../src/network.js";
import { advanceArchive } from "../src/customer-events.js";

const c = connect(JSON.parse(readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8")));
if (c.chain.net.passphrase !== TESTNET.passphrase) throw new Error("This index is for testnet.");
const file = new URL("../src/settlements.json", import.meta.url);
const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
const index = await advanceArchive(c, saved);
console.log(index.from, index.through, Object.keys(index.market).length, Object.keys(index.jobs).length, index.rents.length);
writeFileSync(file, JSON.stringify(index, null, 2) + "\n");
