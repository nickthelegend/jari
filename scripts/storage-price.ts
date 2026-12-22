/** What testnet charges to keep a kilobyte, worked out from the network's own settings on the ledger. */
import { rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET } from "../packages/sdk/src/index.ts";

const DAY = 17_280; // ledgers of 5 s
/** Test XLM for 1 KB of contract data for 30 days, at this ledger. */
export async function storagePrice(server = new rpc.Server(TESTNET.rpcUrl)): Promise<{ kb30: number; ledger: number }> {
  const S = xdr.ConfigSettingId;
  const ids = [S.configSettingContractLedgerCostV0, S.configSettingContractLedgerCostExtV0, S.configSettingStateArchival, S.configSettingLiveSorobanStateSizeWindow];
  const got = await server.getLedgerEntries(...ids.map((id) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: id }))));
  // the settings by their own field names, whichever entry they are in
  const all: Record<string, unknown> = {};
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (/window$/i.test(k) && Array.isArray(v)) all.window = v;
      all[k] ??= v;
      walk(v);
    }
  };
  got.entries.forEach((e) => walk(e.val));
  const n = (k: string) => (all[k] === undefined ? fail(k) : Number(all[k]));
  const fail = (k: string): never => {
    throw new Error(`testnet's settings don't have ${k}`);
  };
  const window = ((all.window as unknown[]) ?? fail("the size window")).map(Number);
  const size = window.reduce((a, x) => a + x, 0) / window.length;
  const [target, low, high, growth] = [n("sorobanStateTargetSizeBytes"), n("rentFee1KbSorobanStateSizeLow"), n("rentFee1KbSorobanStateSizeHigh"), n("sorobanStateRentFeeGrowthFactor")];
  // protocol 23: a slope up to the target size, and one `growth` times steeper above it
  const rate = size < target ? Math.max(1000, low + ((high - low) * size) / target) : high + (growth * (high - low) * (size - target)) / target;
  return { kb30: (rate * 30 * DAY) / n("persistentRentRateDenominator") / 1e7, ledger: got.latestLedger };
}
