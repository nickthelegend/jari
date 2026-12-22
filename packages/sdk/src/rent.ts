/** What storing something costs on the network right now. It follows how full the whole network is, not what Jari does. */
import { xdr } from "@stellar/stellar-sdk";
import type { Chain } from "./tx.js";

/** XLM to keep a new 1 KB entry for 30 days, worked out from the network's own settings the way it does. */
export async function storagePrice(chain: Chain): Promise<number> {
  const id = xdr.ConfigSettingId;
  const keys = [id.configSettingContractLedgerCostV0, id.configSettingStateArchival, id.configSettingLiveSorobanStateSizeWindow].map((configSettingId) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId })));
  const got = new Map((await chain.server.getLedgerEntries(...keys)).entries.flatMap((e) => (e.val.type === "configSetting" ? [[e.val.configSetting.type, e.val.configSetting.value] as const] : [])));
  const cost = got.get("configSettingContractLedgerCostV0") as xdr.ConfigSettingContractLedgerCostV0 | undefined;
  const keep = got.get("configSettingStateArchival") as xdr.StateArchivalSettings | undefined;
  const sizes = got.get("configSettingLiveSorobanStateSizeWindow") as bigint[] | undefined;
  if (!cost || !keep || !sizes?.length) throw new Error("testnet didn't give its storage settings");
  const size = Number(sizes.reduce((a, b) => a + BigInt(b), 0n)) / sizes.length;
  const target = Number(cost.sorobanStateTargetSizeBytes);
  const low = Number(cost.rentFee1KbSorobanStateSizeLow);
  const high = Number(cost.rentFee1KbSorobanStateSizeHigh);
  const rate = size < target ? Math.max(1000, low + ((high - low) * size) / target) : high + (Number(cost.sorobanStateRentFeeGrowthFactor) * (high - low) * (size - target)) / target;
  return (rate * 30 * 17_280) / Number(keep.persistentRentRateDenominator) / 1e7;
}
