import { OURS, type Jari } from "./deployments.js";
import { Role } from "./types.js";
import { combine, settlements, validArchive, type Archive } from "./customer-events.js";
import saved from "./settlements.json" with { type: "json" };

const TTL = 30_000;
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
export function sharedIndex(c: Jari) {
  const hit = indexes.get(c);
  if (hit && hit.until > Date.now()) return hit.result;
  const result = indexOf(c);
  indexes.set(c, { until: Date.now() + TTL, result });
  return result;
}

/** Share one read of the indexed court jobs across every row and its details. */
const batches = new WeakMap<Archive, ReturnType<NonNullable<Jari["court"]>["jobs"]>>();
export async function settledJobs(c: Jari, index = sharedIndex(c)) {
  if (!c.court) return [];
  const archive = await index;
  let jobs = batches.get(archive);
  if (!jobs) {
    jobs = c.court.jobs(Object.keys(archive.jobs));
    batches.set(archive, jobs);
  }
  return jobs;
}
