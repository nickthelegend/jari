/** What Stellar says about paying addresses. No receipts or owner-supplied flags. */
import { StrKey } from "@stellar/stellar-sdk";
import { OURS, type Jari } from "./deployments.js";
import { Role } from "./types.js";
import { sv } from "./scval.js";
import { fromUnits } from "./network.js";
import { agentOfPlan, marketBooks, type MarketBooks } from "./jobs.js";
import type { AgentRecord } from "./record.js";
import type { Stake } from "./court.js";
import { combine, settlements, validArchive, type Archive } from "./customer-events.js";
import saved from "./settlements.json" with { type: "json" };

// Friendbot creates unrelated testnet wallets. Verified by test/record-customers.ts.
// Add public faucets here by verified funding address, never by starting balance.
const FAUCETS = new Set(["GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR"]);
// The owners and budgets in runs/foreman-*.json and our renters in runs/gain-*.json.
const RECORDED = [
  "GARKDJHD7P5LRHVYXFR75NACOX6UVAPZBQ6MRXBILOVSTF4XMQCSL2Z2",
  "CAOKYQOUCYGG2OLT4KNERSZWN4DDIOUNEIXFREN6VI2Z2G5OP5S5WTAN",
  "GDNUQLIKNRBYL5FBFLVLYDR3DV2UUNQLKWQ2C563URBU3VGWQIVSMLCK",
  "CB3N454SGAPFLD4DH3DN3EPYCJJZ53LTV4LXRABUJN64Z5QAL63ZSOZF",
  "GD2FURNIA6DJKT3OTAEO5WBUZ3OZDQ7KP2NXCDTVTGKFTM2HZXY5QLR2",
  "CB4N3SKK4JBLEEBO34EH4GK4SITDGGUI45DLOBHJDUPRXFTYUQAU4DYQ",
  "GCVSRJLD5WWO5FFPBED4RFADAFLL7CFVR5TDH4ADAYDMEK3UU5AARQEM",
  "GCSPP2B2XCFWIW5NCJSWH6BG3SNGYP5ERLNE7GVHEETTG4MQIZOKJKRR",
  "GBMKP7LLPG7MFU2VDKLTZHEK7TSQNL7ZMPDOM5PFBYQN3UTUNWEA3BJA",
  "GA33GNBVGQHDRBDGH5Q7EODV47HNGJTQRSDONR2FFEZWSY7QV5RZ5ROZ",
  "GD4PLJEX7MSRJP36BDWD6W3WW2HP6J5AFVGVEIQ5EATNQS7FUKUSE6PY",
  "GCROSTQTT7FTBBGSJXEMSLV5SVC526PI4SEQWNWQTFPFF7XBKWCI4FAC",
  "GBDUMVZ72Q2SJ5BDMD3737X2O7FXCKVSRM45VUMZGIDGKYN7AQKL7JIQ",
  "GC5HAW33OXQKBHKKW6LNBOLXF5ZDZQNONAPNCVVIBNJTZ7I67FSJCCAT",
];

export interface CustomerPayment {
  payer: string;
  amount: bigint;
  /** A settlement for this payer if still available. */
  tx?: string;
}
interface Operation {
  type: string;
  transaction_successful: boolean;
  transaction_hash: string;
  account?: string;
  funder?: string;
  from?: string;
  to?: string;
  parameters?: { value: string }[];
  asset_balance_changes?: { type: string; from?: string; to?: string }[];
}
export interface PaymentPage {
  _embedded: { records: Operation[] };
  _links: { self: { href: string } };
}
export type CustomerLink = "owner" | "agent" | "created_by_owner" | "same_creator" | "direct_payment" | "ours";
export interface Customer {
  address: string;
  paid_usdc: string;
  complete: boolean;
  evidence: { kind: CustomerLink; transactions: string[] }[];
}
export interface CustomerReport {
  customers: number | null;
  biggest_share_pct: number | null;
  linked: number | null;
  ours: number | null;
  complete: boolean;
  details: Customer[];
}

const operations = (page?: PaymentPage) => page?._embedded.records.filter((r) => r.transaction_successful && /^[a-f0-9]{64}$/.test(r.transaction_hash)) ?? [];
const creation = (ops: Operation[], who: string) => ops.find((r) => r.type === "create_account" && r.account === who && r.funder);
function full(page?: PaymentPage) {
  if (!page) return false;
  const url = URL.canParse(page._links.self.href) ? new URL(page._links.self.href) : null;
  if (!url) return false;
  const query = url.searchParams;
  return query.get("order") === "asc" && !query.get("cursor") && page._embedded.records.length < Number(query.get("limit"))
    && operations(page).length === page._embedded.records.length;
}
// Horizon also lists transfers inside contract calls. Count a direct token transfer,
// never a settlement, refund, or a transfer routed through another contract.
function directPayment(op: Operation, owner: string, payer: string) {
  const between = (from?: string, to?: string) => (from === owner && to === payer) || (from === payer && to === owner);
  if (op.type === "payment") return between(op.from, op.to);
  if (op.type !== "invoke_host_function" || !op.parameters?.[1] || !op.asset_balance_changes?.some((v) => v.type === "transfer" && between(v.from, v.to))) return false;
  return op.parameters[1].value === sv.symbol("transfer").toXDR("base64");
}

// When Friendbot created the owner, a shared creator cannot qualify. One complete
// owner page then covers every possible creation by the owner and direct payment.
function coversAll(owner: string, page?: PaymentPage) {
  const made = creation(operations(page), owner);
  return !!made?.funder && FAUCETS.has(made.funder) && full(page);
}

/** One hop. A positive link survives gaps, but gaps never give a zero count.
 * A customer is the address paying the contract, including a budget or shared subscription.
 * An operator may have no link to this owner, so report it separately. */
export function customerFacts(input: {
  owner: string; wallet?: string; payments: CustomerPayment[]; incomeComplete: boolean;
  histories: Record<string, PaymentPage | undefined>; operators?: readonly string[];
}): CustomerReport {
  const { owner, wallet, payments, histories, incomeComplete } = input;
  const operators = new Set([...OURS, ...RECORDED, ...(input.operators ?? [])]);
  const ownerOps = operations(histories[owner]);
  const made = creation(ownerOps, owner);
  const covered = coversAll(owner, histories[owner]);
  const sums = new Map<string, { amount: bigint; tx?: string }>();
  let total = 0n, largest = 0n;
  for (const { payer, amount, tx } of payments) {
    if (amount <= 0n) continue;
    const previous = sums.get(payer);
    const sum = (previous?.amount ?? 0n) + amount;
    sums.set(payer, { amount: sum, tx: tx ?? previous?.tx });
    total += amount;
    if (sum > largest) largest = sum;
  }
  let linked = 0, ours = 0;
  const details = Array.from(sums, ([address, { amount, tx }]): Customer => {
    const evidence: Customer["evidence"] = [];
    const add = (kind: CustomerLink, ...hashes: string[]) => evidence.push({ kind, transactions: [...new Set(hashes)] });
    const page = histories[address];
    const ops = operations(page);
    const born = creation(ops, address) ?? creation(ownerOps, address);
    let complete = true;
    if (address === owner || address === wallet) {
      if (tx) add(address === owner ? "owner" : "agent", tx);
      else complete = false;
    }
    if (address !== owner) {
      if (StrKey.isValidEd25519PublicKey(address)) {
        if (born?.funder === owner) add("created_by_owner", born.transaction_hash);
        else if (born?.funder && born.funder === made?.funder && !FAUCETS.has(born.funder)) add("same_creator", made.transaction_hash, born.transaction_hash);
        if (!covered && (!born || !made || !full(page))) complete = false;
      } else {
        // Contract payers have no create_account operation. Direct payments still
        // appear in the owner's history, which must reach its beginning and end.
        if (!made || !full(histories[owner])) complete = false;
      }
      const direct = [...ops, ...ownerOps].filter((op) => directPayment(op, owner, address));
      if (direct.length) add("direct_payment", ...direct.map((op) => op.transaction_hash));
    }
    if (evidence.length) linked++;
    if (operators.has(address)) {
      ours++;
      if (tx) add("ours", tx);
      else complete = false;
    }
    return { address, paid_usdc: fromUnits(amount), evidence, complete };
  });
  const complete = incomeComplete && details.every((d) => d.complete);
  return {
    customers: incomeComplete ? sums.size : null,
    biggest_share_pct: incomeComplete && total ? Number(largest * 10000n / total) / 100 : null,
    linked: complete ? linked : null, ours: incomeComplete ? ours : null, complete, details,
  };
}

export interface CustomerAgent {
  owner: string;
  id: string;
  name: string;
  /** From the record contract, never the signer claimed by a server. */
  trading?: AgentRecord | null;
  /** Reuse the same reads as the agent page or check_agent. */
  books?: Promise<MarketBooks>;
  stake?: Promise<Stake | null>;
}

const TTL = 180_000;
const pages = new Map<string, { until: number; page: Promise<PaymentPage | undefined> }>();
let nextRequest = 0;
let retryAfter = 0;
function history(url: string, address: string) {
  const key = url + "/accounts/" + address + "/payments?order=asc&limit=200";
  const hit = pages.get(key);
  if (hit && hit.until > Date.now()) return hit.page;
  const page = (async () => {
    const start = Math.max(nextRequest, Date.now());
    nextRequest = start + 300;
    await new Promise((resolve) => setTimeout(resolve, start - Date.now()));
    if (Date.now() < retryAfter) return;
    const r = await fetch(key, { signal: AbortSignal.timeout(8000) });
    if (r.status === 429) retryAfter = Date.now() + Math.max(60, Number(r.headers.get("Retry-After")) || 0) * 1000;
    if (!r.ok) return;
    const p = await r.json() as PaymentPage;
    if (Array.isArray(p?._embedded?.records) && p._links?.self?.href) return p;
  })().catch(() => undefined);
  for (const [k, item] of pages) if (item.until <= Date.now()) pages.delete(k);
  pages.set(key, { until: Date.now() + TTL, page });
  return page;
}

export const packagedArchive = (c: Jari): Archive | null => validArchive(c, saved) ? saved : null;

// As on the page, use our published owner's registry address. A missing listing,
// a slow lookup or an older server must not make the package unusable.
async function publishedArchive(c: Jari): Promise<Archive | null> {
  const signal = AbortSignal.timeout(1500);
  const load = async () => {
    const info = await c.registry.get(OURS[0], Role.Provider);
    if (signal.aborted || info?.who !== OURS[0] || !info.endpoint.startsWith("https://")) return null;
    const url = info.endpoint.replace(/\/$/, "") + "/settlements";
    const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
    if (!response.ok || Number(response.headers.get("content-length")) > 2_000_000) return null;
    const value = await response.json();
    return validArchive(c, value) ? value : null;
  };
  return Promise.race([
    load().catch(() => null),
    new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true })),
  ]);
}

// The ids locate ledger entries. Always read the money and parties from those entries.
export async function indexOf(c: Jari) {
  const [{ oldestLedger, latestLedger }, remote] = await Promise.all([c.chain.server.getHealth(), publishedArchive(c)]);
  let prior = packagedArchive(c);
  if (prior && prior.through > latestLedger) prior = null;
  // Stellar's public nodes can be some ledgers behind the one our server asked.
  if (remote && remote.through <= latestLedger + 100 && (!prior || (remote.through > prior.through && remote.from <= prior.from))) prior = remote;
  const from = Math.max((prior?.through ?? 0) + 1, oldestLedger);
  const recent = await settlements(c, from, latestLedger);
  const index = combine(prior, recent);
  return { ...index, latestLedger };
}
const indexes = new WeakMap<Jari, { until: number; result: ReturnType<typeof indexOf> }>();
function sharedIndex(c: Jari) {
  const hit = indexes.get(c);
  if (hit && hit.until > Date.now()) return hit.result;
  const result = indexOf(c);
  indexes.set(c, { until: Date.now() + TTL, result });
  return result;
}

/** Paid test USDC, grouped by payer. An open limit, an unclaimed period, a refund or a
 * lost vote pays nothing. Unlabelled transfers can't be attributed from the chain. */
export async function readCustomers(c: Jari, a: CustomerAgent): Promise<CustomerReport> {
  const { owner, id, name, trading } = a;
  const payments: CustomerPayment[] = [];
  const histories: Record<string, PaymentPage | undefined> = {};
  const operators = [...Object.values(c.deployment.accounts), ...(c.deployment.voters ?? []), ...Object.values(c.deployment.contracts.budgets).map((b) => b.contract)];
  const validRecord = trading && trading.owner === owner && trading.name === id && trading.contract === c.record?.id;
  const facts = (incomeComplete: boolean) => customerFacts({ owner, wallet: validRecord ? trading.signer : undefined, payments, histories, operators, incomeComplete });
  try {
    // Court lookups need the index and stake, but needn't wait for all the market books.
    const work = Promise.all([a.stake ?? c.court?.stakeOf(owner, id), sharedIndex(c)]).then(async ([stake, index]) => ({
      stake, index, jobs: stake?.done && c.court ? await c.court.jobs(Object.keys(index.jobs)).catch(() => null) : [],
    }));
    const [books, { stake, index, jobs }] = await Promise.all([a.books ?? marketBooks(c), work]);
    const plans = new Set(books.plans.filter((p) => p.provider === owner && agentOfPlan(p.name) === name).map((p) => p.id));
    const token = c.deployment.tokens.usdc;
    let complete = trading === undefined || !!validRecord;
    for (const ch of books.channels) {
      if (ch.payee !== owner || ch.token !== token || !ch.settled) continue;
      if (ch.plan === null) {
        if (!plans.size) complete = false;
      } else if (plans.has(ch.plan)) payments.push({ payer: ch.payer, amount: ch.settled, tx: index.market["channel" + ch.id] });
    }
    for (const sub of books.subs) {
      if (sub.provider !== owner || sub.token !== token || !plans.has(sub.plan)) continue;
      const amount = sub.pricePerPeriod * BigInt(Object.keys(sub.claimed).length);
      if (amount) payments.push({ payer: sub.subscriber, amount, tx: index.market["sub" + sub.id] });
    }
    if (stake?.done && c.court) {
      if (!jobs) return facts(false);
      const paid = jobs.filter((j) => j && j.owner === owner && j.agent === id && (j.end === "accepted" || j.end === "quiet" || j.end === "done"));
      if (paid.length !== stake.done) complete = false;
      for (const j of paid) if (j) payments.push({ payer: j.payer, amount: j.price, tx: index.jobs[j.id] });
    }
    if (trading && c.gain && c.deployment.contracts.gain) {
      if (!validRecord) return facts(false);
      const ids = index.rents.filter((r) => r.owner === owner && r.n === trading.n);
      const rentals = await c.gain.rentals(ids);
      rentals.forEach((r, i) => {
        if (r?.earned && r.owner === owner && r.n === trading.n) payments.push({ payer: r.who, amount: r.offer.price, tx: ids[i].tx });
        else complete = false;
      });
      if (index.from > c.deployment.contracts.gain.deployLedger || index.through < index.latestLedger) {
        if (await c.gain.agent(trading)) complete = false;
      }
    }
    // Prioritise larger payers. No unbounded pagination or requests for contract addresses.
    const amounts = new Map<string, bigint>();
    for (const p of payments) if (p.payer !== owner && StrKey.isValidEd25519PublicKey(p.payer)) amounts.set(p.payer, (amounts.get(p.payer) ?? 0n) + p.amount);
    const top = [...amounts].sort((a, b) => Number(b[1] - a[1])).slice(0, 4).map(([who]) => who);
    if (payments.some((p) => p.payer !== owner)) {
      histories[owner] = await history(c.chain.net.horizonUrl, owner);
      if (!coversAll(owner, histories[owner])) await Promise.all(top.map(async (who) => {
        histories[who] = await history(c.chain.net.horizonUrl, who);
      }));
    }
    return facts(complete);
  } catch {
    return facts(false);
  }
}
