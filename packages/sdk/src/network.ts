/** Stellar testnet constants Pumasi uses. Every address here was checked live on Dec 17 2026. */
export const TESTNET = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  friendbot: "https://friendbot.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
  explorerApi: "https://api.stellar.expert/explorer/testnet",
  /** Native XLM Stellar Asset Contract. */
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  /** Circle's testnet USDC: classic asset and its Stellar Asset Contract. */
  usdc: {
    code: "USDC",
    issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    sac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  },
  /** Soroswap testnet deployment (not ours). */
  soroswap: {
    router: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
    factory: "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY",
  },
  /** Blend v2 testnet (not ours). Blend testnet prices come from Blend's `oraclemock`. */
  blend: {
    poolFactory: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
    pool: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
    /** Blend's own testnet USDC (not Circle's). */
    usdc: "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU",
  },
} as const;

export interface NetworkConfig {
  rpcUrl: string;
  horizonUrl: string;
  passphrase: string;
  explorer: string;
  explorerApi: string;
}

/** USDC and XLM both use 7 decimals on Stellar. */
export const DECIMALS = 7;
export const UNIT = 10_000_000n;

/** "5" -> 50000000n, "0.1234567" -> 1234567n. Refuses more than 7 decimals. */
export function toUnits(amount: string | number): bigint {
  const s = String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`not a plain decimal amount: ${s}`);
  const [w, f = ""] = s.split(".");
  if (f.length > DECIMALS) throw new Error(`more than ${DECIMALS} decimals: ${s}`);
  return BigInt(w) * UNIT + BigInt((f + "0000000").slice(0, DECIMALS));
}

/** 453912345n -> "45.3912345" */
export function fromUnits(units: bigint | number | string): string {
  const v = BigInt(units);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / UNIT;
  const f = (a % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${w}${f ? "." + f : ""}`;
}
