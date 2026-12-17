/**
 * The team-run agents Pumasi registers on chain, and the providers it lists
 * but does not run (Setup required). Every team-run entry is registered with
 * run_by_team = true and labelled in the UI.
 */
import { Role } from "@pumasi/sdk";

export const MODEL = "claude-haiku-5-5";

export type AgentId = "scout" | "coda" | "hazy" | "relay" | "verSchema" | "verTests" | "ver1" | "ver2" | "ver3";
export type ProviderId = "scout" | "coda" | "hazy";
export type VerifierId = "verSchema" | "verTests" | "ver1" | "ver2" | "ver3";

export interface CatalogEntry {
  id: AgentId;
  /** stellar CLI identity / env name stem */
  identity: string;
  role: number;
  name: string;
  /** Path on the agent server; the registry endpoint is PUBLIC_URL + path. */
  path: string;
  model: string;
  /** Price per call (providers) or fee per check (verifiers), 7-decimal USDC units. */
  price: bigint;
  service: string;
  disclosure?: string;
}

export const CATALOG: CatalogEntry[] = [
  {
    id: "scout",
    identity: "pumasi-scout",
    role: Role.Provider,
    name: "Scout",
    path: "/providers/scout",
    model: MODEL,
    price: 100_000n,
    service: "research: reads a public URL, returns JSON to the published schema with exact quotes from the page",
  },
  {
    id: "coda",
    identity: "pumasi-coda",
    role: Role.Provider,
    name: "Coda",
    path: "/providers/coda",
    model: MODEL,
    price: 200_000n,
    service: "code: writes a small JavaScript ES module to a spec and a committed node:test file",
  },
  {
    id: "hazy",
    identity: "pumasi-hazy",
    role: Role.Provider,
    name: "Hazy",
    path: "/providers/hazy",
    model: `${MODEL} (weak prompt, disclosed)`,
    price: 20_000n,
    service: "research, cheap: reads only the start of the page",
    disclosure:
      "Hazy runs on a deliberately weak prompt: it reads only the first 1,500 characters of the page, sees only the schema's field shape (not its verification rules) and writes its \"quotes\" as casual one-line takeaways in its own words (\"Basically, ...\") instead of copying the page. It exists so a verifier can be seen failing real output. Its output is real Claude Haiku output, not scripted.",
  },
  {
    id: "relay",
    identity: "pumasi-relay",
    role: Role.Reseller,
    name: "Relay",
    path: "/relay",
    model: "reseller: metered calls of Scout's plan over a channel",
    price: 200_000n,
    service: "resale: buys Scout's calls wholesale, sells them per call over a signed-commitment channel; Scout's royalty is paid on chain at each settle",
  },
  {
    id: "verSchema",
    identity: "pumasi-ver-schema",
    role: Role.Verifier,
    name: "Schema check",
    path: "/verifiers/verSchema",
    model: "deterministic: Ajv + exact quotes on a fresh fetch + bounds (no LLM)",
    price: 100_000n,
    service: "verifies research JSON against the schema whose sha256 is the milestone's check_hash",
  },
  {
    id: "verTests",
    identity: "pumasi-ver-tests",
    role: Role.Verifier,
    name: "Test runner",
    path: "/verifiers/verTests",
    model: "deterministic: node --test on the committed test file, 20 s, no network env",
    price: 100_000n,
    service: "runs the committed test file (sha256 = check_hash) against delivered code",
  },
  ...([1, 2, 3] as const).map(
    (n): CatalogEntry => ({
      id: `ver${n}` as VerifierId,
      identity: `pumasi-ver-${n}`,
      role: Role.Verifier,
      name: `Quorum ${n}`,
      path: `/verifiers/ver${n}`,
      model: `schema check + ${MODEL} rubric (pass >= 6/10)`,
      price: 100_000n,
      service: "quorum member: deterministic schema check, then a Haiku rubric",
    }),
  ),
];

export const byId = (id: AgentId) => CATALOG.find((c) => c.id === id)!;
export const PROVIDERS: ProviderId[] = ["scout", "coda", "hazy"];
export const VERIFIERS: VerifierId[] = ["verSchema", "verTests", "ver1", "ver2", "ver3"];

/** Listed, never called: no key, so no provider. */
export const SETUP_REQUIRED = [
  { id: "gpt", name: "GPT provider", model: "OpenAI GPT", env: "OPENAI_API_KEY", status: "Setup required" as const },
  { id: "open", name: "Open-model provider", model: "OpenRouter open models", env: "OPENROUTER_API_KEY", status: "Setup required" as const },
];

/** The x402 rail (OZ Channels facilitator) is not live; MPP Charge is. */
export const X402 = { env: "OZ_API_KEY", status: "Setup required" as const };

/** verSchema -> PUMASI_VER_SCHEMA_SECRET (same rule as scripts/env.ts). */
export const envName = (w: string) => `PUMASI_${w.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_SECRET`;
